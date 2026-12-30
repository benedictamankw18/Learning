<?php

declare(strict_types=1);

test('Institution feature controls are enabled and persisted', function () {
    $html = file_get_contents(__DIR__ . '/../../lms-frontend/admin/page/institution-settings.html');
    $controller = file_get_contents(__DIR__ . '/../src/Controllers/InstitutionController.php');
    $repository = file_get_contents(__DIR__ . '/../src/Repositories/InstitutionRepository.php');

    assertContains('name="allow_parent_registration"', $html);
    assertContains('name="allow_student_self_enrollment"', $html);
    assertContains('name="require_email_verification"', $html);
    assertContains('name="messages_locked"', $html);
    assertFalse(str_contains($html, 'Coming Soon'), 'Feature controls must not remain labelled Coming Soon');
    assertContains("'allow_parent_registration'", $repository);
    assertContains("'allow_student_self_enrollment'", $repository);
    assertContains("'require_email_verification'", $repository);
});

test('Public registration and email verification routes are wired', function () {
    $routes = file_get_contents(__DIR__ . '/../src/Routes/api.php');
    $auth = file_get_contents(__DIR__ . '/../src/Controllers/AuthController.php');
    $registerPage = file_get_contents(__DIR__ . '/../../lms-frontend/auth/register.html');
    $verifyPage = file_get_contents(__DIR__ . '/../../lms-frontend/auth/verify-email.html');

    assertContains('POST /auth/register', $routes);
    assertContains('POST /auth/verify-email', $routes);
    assertContains('POST /auth/resend-email-verification', $routes);
    assertContains('allow_parent_registration', $auth);
    assertContains('allow_student_self_enrollment', $auth);
    assertContains('is_email_verified', $auth);
    assertContains('allow_registration', $auth);
    assertContains('require_verification', $auth);
    assertContains('Institution Code', $registerPage);
    assertContains('AuthAPI.verifyEmail', $verifyPage);
});

test('Email verification migration is additive', function () {
    $migration = file_get_contents(__DIR__ . '/../migrations/add_user_email_verification_fields.php');
    $schema = file_get_contents(__DIR__ . '/../../db/init/01-lms.sql');

    assertContains('is_email_verified', $migration);
    assertContains('email_verification_token_hash', $migration);
    assertContains('email_verification_expires_at', $migration);
    assertContains('is_email_verified', $schema);
});

test('Admin-created users receive purpose-scoped invitations and activate on acceptance', function () {
    $userController = file_get_contents(__DIR__ . '/../src/Controllers/UserController.php');
    $userRepository = file_get_contents(__DIR__ . '/../src/Repositories/UserRepository.php');
    $authController = file_get_contents(__DIR__ . '/../src/Controllers/AuthController.php');
    $emailService = file_get_contents(__DIR__ . '/../src/Services/EmailService.php');
    $resetPage = file_get_contents(__DIR__ . '/../../lms-frontend/assets/js/reset-password.js');
    $migration = file_get_contents(__DIR__ . '/../migrations/add_password_reset_token_type.php');
    $schema = file_get_contents(__DIR__ . '/../../db/init/01-lms.sql');

    assertContains("'is_active' => 0", $userController);
    assertContains("'account_invitation'", $userController);
    assertContains('sendAccountInvitationEmail', $emailService);
    assertContains('&invitation=1', $emailService);
    assertContains('Activate Account', $resetPage);
    assertContains('token_type', $migration);
    assertContains('token_type', $schema);
    assertContains('completeAccountInvitation', $authController);
    assertContains("is_email_verified = 1", $userRepository);
    assertContains("token_type = 'account_invitation'", $userRepository);
});
