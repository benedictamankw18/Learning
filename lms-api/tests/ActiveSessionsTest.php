<?php

declare(strict_types=1);

use App\Repositories\RefreshTokenRepository;
use App\Utils\JWTHandler;

test('Active Sessions routes, controller and frontend controller are wired', function () {
    $routes = file_get_contents(__DIR__ . '/../src/Routes/api.php');
    $auth = file_get_contents(__DIR__ . '/../src/Controllers/AuthController.php');
    $middleware = file_get_contents(__DIR__ . '/../src/Middleware/AuthMiddleware.php');
    $frontend = file_get_contents(__DIR__ . '/../../lms-frontend/assets/js/active-sessions.js');
    $config = file_get_contents(__DIR__ . '/../../lms-frontend/assets/js/config.js');
    $api = file_get_contents(__DIR__ . '/../../lms-frontend/assets/js/api.js');

    assertContains('GET /auth/sessions', $routes);
    assertContains('DELETE /auth/sessions/{id}', $routes);
    assertContains('POST /auth/sessions/revoke-others', $routes);
    assertContains('function getSessions', $auth);
    assertContains('function revokeSession', $auth);
    assertContains('function revokeOtherSessions', $auth);
    assertContains("'sid' => \$refreshJti", $auth);
    assertContains("'sid' => \$newJti", $auth);
    assertContains('revokeOthersForUser', $auth);
    assertContains('isSessionActive', $middleware);
    assertContains('Session has been revoked', $middleware);
    assertContains('Current Session', $frontend);
    assertContains('Active now', $frontend);
    assertContains('AUTH_SESSIONS_REVOKE_OTHERS', $config);
    assertContains('revokeOtherSessions', $api);

    foreach (['admin', 'teacher', 'student', 'parent'] as $role) {
        $dashboard = file_get_contents(__DIR__ . "/../../lms-frontend/{$role}/dashboard.html");
        assertContains('../assets/js/active-sessions.js', $dashboard);
        $profile = file_get_contents(__DIR__ . "/../../lms-frontend/{$role}/page/myprofile.html");
        assertContains('Sign Out All Other Sessions', $profile);
    }
    assertContains('sessions-tab', file_get_contents(__DIR__ . '/../../lms-frontend/parent/page/myprofile.html'));
});

test('RefreshTokenRepository lists active sessions and revokes individual or other sessions', function () {
    $pdo = testDatabase();
    if (!$pdo) {
        skip('database is not reachable');
    }
    if (!testTableExists($pdo, 'refresh_tokens')) {
        skip('refresh_tokens table has not been migrated');
    }

    $userId = (int) $pdo->query('SELECT user_id FROM users ORDER BY user_id LIMIT 1')->fetchColumn();
    if ($userId <= 0) {
        skip('no users exist to own refresh tokens');
    }

    $repo = new RefreshTokenRepository();
    $currentJti = bin2hex(random_bytes(32));
    $otherJti = bin2hex(random_bytes(32));
    $thirdJti = bin2hex(random_bytes(32));
    $jtis = [$currentJti, $otherJti, $thirdJti];

    try {
        assertTrue($repo->create($userId, 'current-' . bin2hex(random_bytes(16)), $currentJti, time() + 3600, 'Mozilla/5.0 Chrome/120 Windows NT 10.0', '127.0.0.1'));
        assertTrue($repo->create($userId, 'other-' . bin2hex(random_bytes(16)), $otherJti, time() + 3600, 'Mozilla/5.0 Safari/605.1.15 iPhone', '127.0.0.2'));
        assertTrue($repo->create($userId, 'third-' . bin2hex(random_bytes(16)), $thirdJti, time() + 3600, 'test-agent', '127.0.0.3'));

        assertTrue($repo->isSessionActive($userId, $currentJti));
        assertFalse($repo->isSessionActive($userId, 'not-a-session'));

        $active = $repo->findActiveByUser($userId);
        $found = array_column($active, 'jti');
        assertContains($currentJti, implode(',', $found));
        assertContains($otherJti, implode(',', $found));
        assertContains($thirdJti, implode(',', $found));

        $otherRow = $repo->findByJti($otherJti);
        assertNotNull($otherRow);
        assertTrue($repo->revokeByIdForUser((int) $otherRow['id'], $userId));
        assertFalse($repo->isSessionActive($userId, $otherJti));
        assertTrue($repo->isSessionActive($userId, $currentJti));

        assertTrue($repo->revokeOthersForUser($userId, $currentJti));
        assertFalse($repo->isSessionActive($userId, $thirdJti));
        assertTrue($repo->isSessionActive($userId, $currentJti));
    } finally {
        $placeholders = implode(',', array_fill(0, count($jtis), '?'));
        $stmt = $pdo->prepare("DELETE FROM refresh_tokens WHERE jti IN ({$placeholders})");
        $stmt->execute($jtis);
    }
});

test('JWTHandler embeds the session id inside access tokens', function () {
    try {
        $jti = JWTHandler::generateJti();
        $accessToken = JWTHandler::generateAccessToken([
            'user_id' => 1,
            'email' => 'test@example.com',
            'sid' => $jti,
        ]);
        $payload = JWTHandler::validateToken($accessToken);
    } catch (\RuntimeException $e) {
        skip('JWT secret is not configured: ' . $e->getMessage());
    }

    assertSame($jti, $payload->data->sid);
});
