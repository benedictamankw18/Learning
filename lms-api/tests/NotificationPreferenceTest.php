<?php

declare(strict_types=1);

use App\Repositories\NotificationPreferenceRepository;

test('Notification preference migration and schema are present', function () {
    $migration = file_get_contents(__DIR__ . '/../migrations/create_user_notification_preferences_table.php');
    $schema = file_get_contents(__DIR__ . '/../../db/init/01-lms.sql');
    assertContains('CREATE TABLE IF NOT EXISTS `user_notification_preferences`', $migration);
    assertContains('desktop_enabled', $migration);
    assertContains('attendance_reminders', $migration);
    assertContains('assessment_reminders', $migration);
    assertContains('announcements', $migration);
    assertContains('sms_enabled', $migration);
    assertContains('system_maintenance', $migration);
    assertContains('CREATE TABLE IF NOT EXISTS `user_notification_preferences`', $schema);
});

test('Notification preference API routes and controller are wired', function () {
    $routes = file_get_contents(__DIR__ . '/../src/Routes/api.php');
    $controller = file_get_contents(__DIR__ . '/../src/Controllers/NotificationController.php');
    $frontend = file_get_contents(__DIR__ . '/../../lms-frontend/common/js/notifications.js');

    assertContains('/notification-preferences', $routes);
    assertContains('getPreferences', $controller);
    assertContains('updatePreferences', $controller);
    assertContains('new Notification', $frontend);
});

test('NotificationPreferenceRepository creates and updates preferences', function () {
    $pdo = testDatabase();
    if (!$pdo) {
        skip('database is not reachable');
    }
    if (!testTableExists($pdo, 'user_notification_preferences')) {
        skip('user_notification_preferences table has not been migrated');
    }

    $userId = (int) $pdo->query('SELECT user_id FROM users ORDER BY user_id LIMIT 1')->fetchColumn();
    if ($userId <= 0) {
        skip('no users exist to own notification preferences');
    }

    $repo = new NotificationPreferenceRepository();
    $existing = $repo->findByUserId($userId);
    try {
        $updated = $repo->updateForUser($userId, [
            'email_enabled' => 0,
            'desktop_enabled' => 1,
            'assignment_submissions' => 0,
            'attendance_reminders' => 0,
            'grade_updates' => 1,
            'schedule_changes' => 0,
        ]);

        assertSame(0, (int) $updated['email_enabled']);
        assertSame(1, (int) $updated['desktop_enabled']);
        assertSame(0, (int) $updated['attendance_reminders']);
        assertSame(1, (int) $updated['grade_updates']);
    } finally {
        if ($existing) {
            $repo->updateForUser($userId, $existing);
        } else {
            $pdo->prepare('DELETE FROM user_notification_preferences WHERE user_id = :user_id')
                ->execute(['user_id' => $userId]);
        }
    }
});
