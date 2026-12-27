<?php

declare(strict_types=1);

test('Inactive institutions block login, access tokens and refresh renewal', function () {
    $auth = file_get_contents(__DIR__ . '/../src/Controllers/AuthController.php');
    $middleware = file_get_contents(__DIR__ . '/../src/Middleware/AuthMiddleware.php');
    $login = testMethodBody($auth, 'login');
    $refresh = testMethodBody($auth, 'refresh');
    $institutionCheck = testMethodBody($auth, 'isInstitutionInactive');
    $accessCheck = testMethodBody($middleware, 'handle');

    assertContains('isInstitutionInactive($user)', $login);
    assertContains('revokeAllForUser', $login);
    assertContains("Response::unauthorized('Institution is inactive')", $login);

    assertContains('isInstitutionInactive($user)', $refresh);
    assertContains('revokeAllForUser', $refresh);
    assertContains("Response::unauthorized('Institution is inactive')", $refresh);

    assertContains('$user[\'institution_id\']', $institutionCheck);
    assertContains('return false', $institutionCheck);
    assertContains('$institution[\'status\']', $institutionCheck);

    assertContains('$user[\'institution_status\']', $accessCheck);
    assertContains('revokeAllForUser', $accessCheck);
    assertContains("Response::unauthorized('Institution is inactive')", $accessCheck);
    assertContains('LEFT JOIN institutions i ON i.institution_id = u.institution_id', $middleware);
});

test('Logout remains available without authentication for blocked users', function () {
    $routes = file_get_contents(__DIR__ . '/../src/Routes/api.php');
    assertContains("'POST /auth/logout' => ['controller' => 'AuthController', 'method' => 'logout', 'auth' => false]", $routes);
});
