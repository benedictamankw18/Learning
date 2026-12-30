<?php

use App\Services\MfaService;

test('MFA validates RFC 6238 TOTP codes within the allowed clock window', function () {
    $secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

    assertSame(1, MfaService::verifyTotp($secret, '287082', 59));
    assertSame(1, MfaService::verifyTotp($secret, '287082', 30));
    assertSame(null, MfaService::verifyTotp($secret, '000000', 59));
    assertSame(null, MfaService::verifyTotp($secret, '12345', 59));
});

test('MFA recovery codes are unique, formatted, and stored as one-way verifiable hashes', function () {
    $codes = MfaService::generateRecoveryCodes();

    assertSame(10, count($codes));
    assertSame(10, count(array_unique($codes)));
    foreach ($codes as $code) {
        assertTrue((bool) preg_match('/^[A-F0-9]{4}(?:-[A-F0-9]{4}){3}$/', $code));
        $hash = MfaService::hashRecoveryCode($code);
        assertTrue(MfaService::verifyRecoveryCode(strtolower(str_replace('-', '', $code)), $hash));
        assertFalse(MfaService::verifyRecoveryCode('0000-0000-0000-0000', $hash));
    }
});

test('MFA tables and routes are included in migration and login flows', function () {
    $root = dirname(__DIR__, 2);
    $service = (string) file_get_contents(__DIR__ . '/../src/Services/MfaService.php');
    $controller = (string) file_get_contents(__DIR__ . '/../src/Controllers/AuthController.php');
    $routes = (string) file_get_contents(__DIR__ . '/../src/Routes/api.php');
    $migration = (string) file_get_contents(__DIR__ . '/../migrations/create_user_mfa_tables.php');
    $schema = (string) file_get_contents($root . '/db/init/07-user-mfa.sql');
    $mainSchema = (string) file_get_contents($root . '/db/init/01-lms.sql');
    $frontend = (string) file_get_contents($root . '/lms-frontend/admin/js/mfa-settings.js');
    $profile = (string) file_get_contents($root . '/lms-frontend/admin/page/myprofile.html');
    $profileController = (string) file_get_contents($root . '/lms-frontend/admin/js/myprofile.js');
    $dashboard = (string) file_get_contents($root . '/lms-frontend/admin/dashboard.html');
    $adminCss = (string) file_get_contents($root . '/lms-frontend/admin/admin.css');
    $login = (string) file_get_contents($root . '/lms-frontend/assets/js/login.js');
    $envExample = (string) file_get_contents($root . '/.env.example');
    $dockerEnvExample = (string) file_get_contents($root . '/lms-api/.env.docker.example');

    foreach (['user_mfa_settings', 'user_mfa_recovery_codes', 'user_mfa_login_challenges'] as $table) {
        assertContains($table, $migration);
        assertContains($table, $schema);
        assertContains($table, $mainSchema);
    }
    assertContains('aes-256-gcm', $service);
    assertContains('password_hash', $service);
    assertContains('MFA_ENCRYPTION_KEY', $service);
    assertFalse(str_contains($service, 'otpauth://'));
    assertContains('MFA_ENCRYPTION_KEY=', $envExample);
    assertContains('MFA_ENCRYPTION_KEY=', $dockerEnvExample);
    assertContains('completeLoginChallenge', $controller);
    assertContains('/auth/login/2fa', $routes);
    assertContains('/auth/mfa/setup', $routes);
    assertContains('regenerateMfaRecoveryCodes', $frontend);
    assertContains('mfaStatusTitle', $profile);
    assertFalse(str_contains($profile, 'mfaOtpAuthLink'));
    assertContains('mfaQrCode', $profile);
    assertContains('window.qrcode', $frontend);
    assertContains('qrCode.createDataURL', $frontend);
    assertContains('../assets/vendor/qrcode/qrcode.js', $dashboard);
    assertContains('mfaRecoveryCodesView', $profile);
    assertContains('mfaProfileStatus', $profile);
    assertContains('.mfa-section [hidden]', $adminCss);
    assertContains('mfaProfileStatus', $frontend);
    assertContains('#personal-tab .panel-actions .btn-cancel, #preferences-tab .panel-actions .btn-cancel', $profileController);
    assertFalse(str_contains($frontend, 'otpauth_uri'));
    assertContains('completeMfaLogin', $login);
});
