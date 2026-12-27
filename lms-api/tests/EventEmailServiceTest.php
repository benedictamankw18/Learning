<?php

declare(strict_types=1);

use App\Repositories\NotificationPreferenceRepository;
use App\Services\EmailService;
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
}

test('EventEmailService maps notification types to preference categories', function () {
    $service = new EventEmailService();

    assertSame('grade_updates', $service->categoryForType('grade_report_published_student'));
    assertSame('grade_updates', $service->categoryForType('grading'));
    assertSame('assignment_submissions', $service->categoryForType('assignment_submitted'));
    assertSame('assignment_submissions', $service->categoryForType('assessment_submission_graded'));
    assertSame('attendance_reminders', $service->categoryForType('attendance_reminder'));
    assertSame('schedule_changes', $service->categoryForType('timetable_published'));
    assertSame('announcements', $service->categoryForType('announcement'));
    assertSame(null, $service->categoryForType('user_created'));
    assertSame(null, $service->categoryForType(null));
});

test('Event notifications, assignment submissions and reminders respect email preferences', function () {
    $notificationRepo = file_get_contents(__DIR__ . '/../src/Repositories/NotificationRepository.php');
    $assignmentController = file_get_contents(__DIR__ . '/../src/Controllers/AssignmentController.php');
    $attendanceWorker = file_get_contents(__DIR__ . '/../scripts/attendance_reminder_worker.php');
    $myprofile = file_get_contents(__DIR__ . '/../../lms-frontend/teacher/js/myprofile.js');
    $desktopPoll = file_get_contents(__DIR__ . '/../../lms-frontend/common/js/notifications.js');

    assertContains('EventEmailService', $notificationRepo);
    assertContains("'notification_type' => 'assignment_submitted'", $assignmentController);
    assertContains('enable_email_notifications', $attendanceWorker);
    assertContains('COALESCE(unp.email_enabled, 1)', $attendanceWorker);
    assertContains("permission !== 'granted'", $myprofile);
    assertContains('desktop.checked = false', $myprofile);
    assertContains('isSignedIn()', $desktopPoll);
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
