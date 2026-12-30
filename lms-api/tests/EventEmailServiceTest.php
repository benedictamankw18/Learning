<?php

declare(strict_types=1);

use App\Repositories\NotificationPreferenceRepository;
use App\Services\EmailService;
use App\Services\AgooSmsService;
use App\Services\EventEmailService;

/** Test double that records outgoing emails without touching SMTP or the Resend API. */
class RecordingEventTestEmailService extends EmailService
{
    /** @var array<int, array{0:string,1:string,2:string}> */
    public array $sent = [];

    public function __construct()
    {
    }

    public function isEnabled(): bool
    {
        return true;
    }

    public function send(
        string $to,
        string $subject,
        string $body,
        ?string $toName = null,
        ?string $altBody = null,
        array $attachments = []
    ): bool {
        $this->sent[] = [$to, $subject, $body];
        return true;
    }
}

/** Test double that isolates recipient preference checks from global system settings. */
class GloballyEnabledEventEmailService extends EventEmailService
{
    public function isGloballyEnabled(): bool
    {
        return true;
    }

    public function isSmsGloballyEnabled(): bool
    {
        return true;
    }
}

test('EventEmailService maps notification types to preference categories', function () {
    $service = new EventEmailService();

    assertSame('grade_updates', $service->categoryForType('grade_report_published_student'));
    assertSame('grade_updates', $service->categoryForType('grading'));
    assertSame('grade_updates', $service->categoryForType('assignment_graded'));
    assertSame('grade_updates', $service->categoryForType('assessment_published'));
    assertSame('assignment_submissions', $service->categoryForType('assignment_submitted'));
    assertSame('assignment_submissions', $service->categoryForType('assignment_activated'));
    assertSame('assignment_submissions', $service->categoryForType('assessment_submission_graded'));
    assertSame('attendance_reminders', $service->categoryForType('attendance_reminder'));
    assertSame('schedule_changes', $service->categoryForType('timetable_published'));
    assertSame('schedule_changes', $service->categoryForType('class_subject_assigned'));
    assertSame('announcements', $service->categoryForType('course_material_created'));
    assertSame('system_maintenance', $service->categoryForType('message_received'));
    assertSame('announcements', $service->categoryForType('announcement'));
    assertSame('system_maintenance', $service->categoryForType('user_created'));
    assertSame('system_maintenance', $service->categoryForType(null));
});

test('AgooSMS sends authenticated JSON and normalizes Ghanaian mobile numbers', function () {
    assertFalse((new AgooSmsService(null, 'test-api-key'))->isConfigured());

    $request = null;
    $sms = new AgooSmsService(function (string $url, array $headers, string $body) use (&$request): array {
        $request = [$url, $headers, json_decode($body, true)];
        return ['status' => 200, 'body' => '{"success":true}'];
    }, 'test-api-key', 'LMSAlerts');

    assertTrue($sms->send('020 123 4567', str_repeat('A', 500)));
    assertSame('https://api.agoosms.com/v1/sms/send', $request[0]);
    assertContains('X-API-Key: test-api-key', implode("\n", $request[1]));
    assertSame('+233201234567', $request[2]['to']);
    assertSame(str_repeat('A', 480), $request[2]['message']);
    assertSame('LMSAlerts', $request[2]['senderId']);
});

test('AgooSMS rejects unsuccessful responses and sends multi-recipient batches', function () {
    $failedSms = new AgooSmsService(
        static fn(): array => ['status' => 200, 'body' => '{"success":false}'],
        'test-api-key',
        'LMSAlerts'
    );
    assertFalse($failedSms->send('0201234567', 'Assignment is active'));

    $request = null;
    $bulkSms = new AgooSmsService(
        function (string $url, array $headers, string $body) use (&$request): array {
            $request = [$url, $headers, json_decode($body, true)];
            return ['status' => 200, 'body' => '{"success":true,"data":{"recipientCount":2}}'];
        },
        'test-api-key',
        'LMSAlerts'
    );

    assertSame(2, $bulkSms->sendBulk(
        ['020 123 4567', '+233201234567', '0241234567'],
        'Assignment is active'
    ));
    assertSame('https://api.agoosms.com/v1/sms/send-bulk', $request[0]);
    assertSame(['+233201234567', '+233241234567'], $request[2]['recipients']);
    assertSame('LMSAlerts', $request[2]['senderId']);
});

test('AgooSMS sender ID is configured through environment examples', function () {
    $rootEnv = file_get_contents(__DIR__ . '/../../.env.example');
    $dockerEnv = file_get_contents(__DIR__ . '/../.env.docker.example');

    assertContains('AGOOSMS_SENDER_ID=', $rootEnv);
    assertContains('AGOOSMS_SENDER_ID=', $dockerEnv);
});

test('Event notifications, assignment submissions and reminders respect email preferences', function () {
    $notificationRepo = file_get_contents(__DIR__ . '/../src/Repositories/NotificationRepository.php');
    $assignmentController = file_get_contents(__DIR__ . '/../src/Controllers/AssignmentController.php');
    $attendanceWorker = file_get_contents(__DIR__ . '/../scripts/attendance_reminder_worker.php');
    $myprofile = file_get_contents(__DIR__ . '/../../lms-frontend/teacher/js/myprofile.js');
    $desktopPoll = file_get_contents(__DIR__ . '/../../lms-frontend/common/js/notifications.js');

    assertContains('EventEmailService', $notificationRepo);
    assertContains("'notification_type' => 'assignment_submitted'", $assignmentController);
    assertContains("'notification_type' => 'assignment_activated'", $assignmentController);
    assertContains("'notification_type' => 'assignment_graded'", $assignmentController);
    assertContains('enable_email_notifications', $attendanceWorker);
    assertContains('COALESCE(unp.email_enabled, 1)', $attendanceWorker);
    assertContains("permission !== 'granted'", $myprofile);
    assertContains('desktop.checked = false', $myprofile);
    assertContains('isSignedIn()', $desktopPoll);
    assertContains("n.target_role = 'all'", $notificationRepo);
});

test('EventEmailService honours email_enabled and category toggles per recipient', function () {
    $pdo = testDatabase();
    if (!$pdo) {
        skip('database is not reachable');
    }
    if (!testTableExists($pdo, 'user_notification_preferences')) {
        skip('user_notification_preferences table has not been migrated');
    }

    $stmt = $pdo->query(
        "SELECT u.user_id, u.email
         FROM users u
         LEFT JOIN parents p ON p.user_id = u.user_id
         WHERE u.is_active = 1
           AND u.email IS NOT NULL
           AND u.email != ''
           AND (p.prefers_email_notifications IS NULL OR p.prefers_email_notifications = 1)
         ORDER BY u.user_id
         LIMIT 1"
    );
    $user = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$user) {
        skip('no active user with a valid email exists');
    }
    $userId = (int) $user['user_id'];

    $repo = new NotificationPreferenceRepository();
    $original = $repo->findByUserId($userId);
    $mailer = new RecordingEventTestEmailService();
    $service = new GloballyEnabledEventEmailService($mailer);

    try {
        $repo->updateForUser($userId, ['email_enabled' => 0, 'grade_updates' => 1]);
        assertFalse($service->shouldSendToUser($userId, 'grade_updates'));

        $repo->updateForUser($userId, ['email_enabled' => 1, 'grade_updates' => 0]);
        assertFalse($service->shouldSendToUser($userId, 'grade_updates'));

        $repo->updateForUser($userId, ['email_enabled' => 1, 'grade_updates' => 1]);
        assertTrue($service->shouldSendToUser($userId, 'grade_updates'));

        $notification = [
            'user_id' => $userId,
            'notification_type' => 'grade_report_published_student',
            'title' => 'Grade report published',
            'message' => 'Your grade report is ready.',
            'link' => '/student/dashboard.html#grades',
        ];
        assertSame(1, $service->dispatch($notification));
        assertSame((string) $user['email'], $mailer->sent[0][0]);
        assertContains('Grade report published', $mailer->sent[0][1]);

        $repo->updateForUser($userId, ['grade_updates' => 0]);
        assertSame(0, $service->dispatch($notification));
    } finally {
        if ($original) {
            $repo->updateForUser($userId, $original);
        } else {
            $pdo->prepare('DELETE FROM user_notification_preferences WHERE user_id = :user_id')
                ->execute(['user_id' => $userId]);
        }
    }
});

test('EventEmailService requires SMS opt-in and category preference', function () {
    $pdo = testDatabase();
    if (!$pdo) {
        skip('database is not reachable');
    }
    if (!testTableExists($pdo, 'user_notification_preferences')) {
        skip('user_notification_preferences table has not been migrated');
    }

    $stmt = $pdo->query(
        "SELECT u.user_id
         FROM users u
         LEFT JOIN parents p ON p.user_id = u.user_id
         WHERE u.is_active = 1
           AND u.phone_number IS NOT NULL
           AND u.phone_number != ''
           AND (p.prefers_sms_notifications IS NULL OR p.prefers_sms_notifications = 1)
         ORDER BY u.user_id
         LIMIT 1"
    );
    $userId = (int) $stmt->fetchColumn();
    if ($userId <= 0) {
        skip('no active user opted in to SMS has a phone number');
    }

    $repo = new NotificationPreferenceRepository();
    $original = $repo->findByUserId($userId);
    $service = new GloballyEnabledEventEmailService();

    try {
        $repo->updateForUser($userId, ['sms_enabled' => 0, 'announcements' => 1]);
        assertFalse($service->shouldSendSmsToUser($userId, 'announcements'));

        $repo->updateForUser($userId, ['sms_enabled' => 1, 'announcements' => 0]);
        assertFalse($service->shouldSendSmsToUser($userId, 'announcements'));

        $repo->updateForUser($userId, ['sms_enabled' => 1, 'announcements' => 1]);
        assertTrue($service->shouldSendSmsToUser($userId, 'announcements'));
    } finally {
        if ($original) {
            $repo->updateForUser($userId, $original);
        } else {
            $pdo->prepare('DELETE FROM user_notification_preferences WHERE user_id = :user_id')
                ->execute(['user_id' => $userId]);
        }
    }
});
