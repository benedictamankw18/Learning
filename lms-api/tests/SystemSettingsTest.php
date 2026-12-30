<?php

declare(strict_types=1);

test('Site settings form loads and persists the configured values', function () {
    $html = file_get_contents(__DIR__ . '/../../lms-frontend/superadmin/page/system.html');
    $script = file_get_contents(__DIR__ . '/../../lms-frontend/superadmin/js/system.js');
    $routes = file_get_contents(__DIR__ . '/../src/Routes/api.php');
    $controller = file_get_contents(__DIR__ . '/../src/Controllers/SystemController.php');
    $repository = file_get_contents(__DIR__ . '/../src/Repositories/SystemSettingsRepository.php');

    assertContains('id="site_name"', $html);
    assertContains('id="site_url"', $html);
    assertContains('id="timezone"', $html);
    assertContains('SystemAPI.getSettings()', $script);
    assertContains('SystemAPI.saveSettings(data)', $script);
    assertContains('PUT /system/settings', $routes);
    assertContains('FILTER_VALIDATE_URL', $controller);
    assertContains('DateTimeZone', $controller);
    assertContains('saveSettings($merged)', $controller);
    assertContains('UPDATE system_settings SET settings', $repository);

    assertContains('id="smtp_host"', $html);
    assertContains('id="smtp_port"', $html);
    assertContains('id="from_address"', $html);
    assertContains('smtp_host: document.getElementById', $script);
    assertContains('smtp_port: parseInt', $script);
    assertContains('from_address: document.getElementById', $script);
    assertContains('id="enable_email_notifications"', $html);
    assertContains('id="enable_sms_notifications"', $html);
    assertContains('enable_email_notifications: document.getElementById', $script);
    assertContains('enable_sms_notifications: document.getElementById', $script);
    assertContains("['enable_email_notifications', 'enable_sms_notifications']", $controller);
    assertContains('Choose either enabled or disabled', $controller);
    assertContains('SystemSettingsRepository())->getSettings()', file_get_contents(__DIR__ . '/../src/Services/EmailService.php'));
    assertContains("\$settings['smtp_host']", file_get_contents(__DIR__ . '/../src/Services/EmailService.php'));
    assertContains("\$settings['smtp_port']", file_get_contents(__DIR__ . '/../src/Services/EmailService.php'));
});
