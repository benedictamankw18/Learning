<?php

declare(strict_types=1);

use App\Controllers\SubscriptionController;
use App\Utils\SubscriptionDate;

test('Subscription request bodies and expiration dates are validated strictly', function () {
    assertSame(['end_date' => '2027-01-31'], SubscriptionController::decodeRequestData('{"end_date":"2027-01-31"}'));
    assertSame(null, SubscriptionController::decodeRequestData('not-json'));
    assertSame(null, SubscriptionController::decodeRequestData('null'));

    assertTrue(SubscriptionController::isValidDate('2027-01-31'));
    assertFalse(SubscriptionController::isValidDate('2027-02-29'));
    assertFalse(SubscriptionController::isValidDate('2027-2-9'));
});

test('Subscription mutations report failed writes and cancel by deactivating institution', function () {
    $controller = file_get_contents(__DIR__ . '/../src/Controllers/SubscriptionController.php');
    $repository = file_get_contents(__DIR__ . '/../src/Repositories/SubscriptionRepository.php');
    $update = testMethodBody($controller, 'update');
    $renew = testMethodBody($controller, 'renew');
    $cancel = testMethodBody($controller, 'cancel');

    assertContains('if (!$this->subscriptionRepository->update($id, $data))', $update);
    assertContains("'subscription_expires_at' => \$newEndDate", $renew);
    assertContains('if (!$this->subscriptionRepository->update($id, [', $renew);
    assertContains("['status' => 'inactive']", $cancel);
    assertContains('if (empty($fields))', $repository);
    assertContains('return false;', $repository);
});

test('Subscription routes and handlers retain Super Admin authorization', function () {
    $controller = file_get_contents(__DIR__ . '/../src/Controllers/SubscriptionController.php');
    $routes = file_get_contents(__DIR__ . '/../src/Routes/api.php');
    $plans = testMethodBody($controller, 'getPlans');

    assertContains('AccessControl::isSuperAdmin($user)', $plans);
    assertContains("'GET /subscriptions/plans' => ['controller' => 'SubscriptionController', 'method' => 'getPlans', 'auth' => true]", $routes);
});

test('Expired institutions are rejected on login and access-token requests', function () {
    $auth = file_get_contents(__DIR__ . '/../src/Controllers/AuthController.php');
    $middleware = file_get_contents(__DIR__ . '/../src/Middleware/AuthMiddleware.php');
    $login = testMethodBody($auth, 'login');
    $refresh = testMethodBody($auth, 'refresh');
    $inactiveCheck = testMethodBody($auth, 'isInstitutionInactive');
    $accessCheck = testMethodBody($middleware, 'handle');

    assertContains('isInstitutionInactive($user)', $login);
    assertContains('isInstitutionInactive($user)', $refresh);
    assertContains('SubscriptionDate::isExpired', $inactiveCheck);
    assertContains('subscription_expires_at', $inactiveCheck);
    assertContains('SubscriptionDate::isExpired', $accessCheck);
    assertContains('institution_subscription_expires_at', $accessCheck);
    assertContains('revokeAllForUser', $accessCheck);
});

test('Expiry date is blocked on the date itself across auth and subscription status paths', function () {
    $today = new DateTimeImmutable('2026-12-27');
    assertTrue(SubscriptionDate::isExpired('2026-12-27', $today));
    assertFalse(SubscriptionDate::isExpired('2026-12-28', $today));

    $auth = file_get_contents(__DIR__ . '/../src/Controllers/AuthController.php');
    $middleware = file_get_contents(__DIR__ . '/../src/Middleware/AuthMiddleware.php');
    $controller = file_get_contents(__DIR__ . '/../src/Controllers/SubscriptionController.php');
    $repository = file_get_contents(__DIR__ . '/../src/Repositories/SubscriptionRepository.php');
    $login = testMethodBody($auth, 'login');
    $refresh = testMethodBody($auth, 'refresh');
    $accessCheck = testMethodBody($middleware, 'handle');
    $create = testMethodBody($controller, 'create');
    $update = testMethodBody($controller, 'update');
    $renew = testMethodBody($controller, 'renew');

    assertContains('isInstitutionInactive($user)', $login);
    assertContains('isInstitutionInactive($user)', $refresh);
    assertContains('SubscriptionDate::isExpired', $accessCheck);
    assertContains('SubscriptionDate::isExpired', $create);
    assertContains('SubscriptionDate::isExpired', $update);
    assertContains('SubscriptionDate::isExpired', $renew);
    assertContains('subscription_expires_at <= CURDATE()', $repository);
    assertContains('subscription_expires_at > CURDATE()', $repository);
    assertContains('if ($daysRemaining <= 0)', $repository);
});
