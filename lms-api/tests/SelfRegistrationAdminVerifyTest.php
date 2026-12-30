<?php

declare(strict_types=1);

test('Role-aware registration options and student/parent flows are wired', function () {
    $routes = file_get_contents(__DIR__ . '/../src/Routes/api.php');
    $auth = file_get_contents(__DIR__ . '/../src/Controllers/AuthController.php');
    $registerPage = file_get_contents(__DIR__ . '/../../lms-frontend/auth/register.html');
    $registerBody = testMethodBody($auth, 'register');
    $linkBody = testMethodBody($auth, 'linkStudentsForParentRegistration');

    assertContains('POST /auth/register/options', $routes);
    assertContains('POST /auth/register', $routes);
    assertContains('public function registrationOptions', $auth);
    assertContains("in_array(\$role, ['parent', 'student'], true)", $auth);
    assertContains('confirm_password', $registerBody);
    assertContains('preg_replace(\'/\\s+/\', \'\', $phoneNumber)', $registerBody);
    assertContains('findByUserId', $registerBody);
    assertContains('$this->parentRepo->update($parentId, $parentPayload)', $registerBody);
    assertContains('linkStudentsForParentRegistration', $registerBody);
    assertContains('student_id_number = :student_id_number', $linkBody);
    assertContains('LOWER(u.email) = :email', $linkBody);
    assertContains('relationship_type', $linkBody);

    assertContains('id="togglePassword"', $registerPage);
    assertContains('id="toggleConfirmPassword"', $registerPage);
    assertContains('id="toggleParentPassword"', $registerPage);
    assertContains('id="toggleParentConfirmPassword"', $registerPage);
    assertContains('required-star', $registerPage);
    assertContains('id="studentPersonalSection"', $registerPage);
    assertContains('id="studentAcademicSection"', $registerPage);
    assertContains('id="studentGuardianSection"', $registerPage);
    assertContains('id="parentPersonalSection"', $registerPage);
    assertContains('id="parentPrefsSection"', $registerPage);
    assertContains('id="parentLinkSection"', $registerPage);
    assertFalse(str_contains($registerPage, 'name="student_id_number"'), 'Self-registration must not ask for a Student ID Number');
    assertFalse(str_contains($registerPage, 'name="enrollment_date"'), 'Self-registration must not ask for an Enrollment Date');
    assertFalse(str_contains($registerPage, 'name="guardian_id"'), 'Parent self-registration must not ask for a Guardian ID');
});

test('Admin email verification routes, scoping, token clearing, and UI actions are wired', function () {
    $routes = file_get_contents(__DIR__ . '/../src/Routes/api.php');
    $userController = file_get_contents(__DIR__ . '/../src/Controllers/UserController.php');
    $userRepository = file_get_contents(__DIR__ . '/../src/Repositories/UserRepository.php');
    $config = file_get_contents(__DIR__ . '/../../lms-frontend/assets/js/config.js');
    $api = file_get_contents(__DIR__ . '/../../lms-frontend/assets/js/api.js');
    $adminJs = file_get_contents(__DIR__ . '/../../lms-frontend/admin/js/users.js');
    $superadminJs = file_get_contents(__DIR__ . '/../../lms-frontend/superadmin/js/users.js');
    $adminHtml = file_get_contents(__DIR__ . '/../../lms-frontend/admin/page/users.html');
    $superadminHtml = file_get_contents(__DIR__ . '/../../lms-frontend/superadmin/page/users.html');

    assertContains('POST /users/{uuid}/verify-email', $routes);
    assertContains('POST /superadmin/users/{uuid}/verify-email', $routes);
    assertContains('function verifyEmailByAdmin', $userController);
    assertContains('function markEmailVerified', $userRepository);
    assertContains('is_email_verified = 1', $userController . $userRepository);
    assertContains('email_verification_token_hash = NULL', $userRepository);
    assertContains('email_verification_expires_at = NULL', $userRepository);
    assertContains('admin_email_verified', $userController);

    $verifyBody = testMethodBody($userController, 'verifyEmailByAdmin');
    assertContains('Only admins can verify user email addresses', $verifyBody);
    assertContains('!$actorIsSuperAdmin && !AccessControl::canManageUser($user, $targetUser)', $verifyBody);
    assertContains('Email address is already verified', $verifyBody);

    assertContains('USER_VERIFY_EMAIL', $config);
    assertContains('SUPERADMIN_USER_VERIFY_EMAIL', $config);
    assertContains('verifyEmail: (uuid) => API.post(API_ENDPOINTS.USER_VERIFY_EMAIL(uuid), {})', $api);
    assertContains('verifyEmail: (uuid) => API.post(API_ENDPOINTS.SUPERADMIN_USER_VERIFY_EMAIL(uuid), {})', $api);

    foreach ([$adminJs, $superadminJs] as $js) {
        assertContains('Verify Email', $js);
        assertContains('Email unverified', $js);
        assertContains('btn-verify', $js);
    }
    assertContains('USER_VERIFY_EMAIL', $adminJs);
    assertContains('SuperAdminUserAPI.verifyEmail', $superadminJs);
    foreach ([$adminHtml, $superadminHtml] as $html) {
        assertContains('.email-unverified-label', $html);
        assertContains('.btn-verify:hover', $html);
    }
});
