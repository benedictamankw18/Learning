<?php

// fixerMarker: 2026-11-30 institution-settings-double-init
// fixerMarker: 2026-11-30 grading-system-limit-150
declare(strict_types=1);

test('institution settings binds once and saves derived fields safely', function () {
    $root = dirname(dirname(__DIR__));

    $js = (string) file_get_contents($root . '/lms-frontend/admin/js/institution-settings.js');

    assertContains('dataset.institutionSettingsBound', $js);
    assertContains("document.querySelectorAll('.file-input-btn')", $js);
    assertContains('wrapper.querySelector(\'input[type="file"]\')', $js);
    assertFalse(str_contains($js, "document.addEventListener('DOMContentLoaded'"));
    assertContains('function revealFirstFieldError', $js);

    $html = (string) file_get_contents($root . '/lms-frontend/admin/page/institution-settings.html');

    assertContains('<button type="button" class="file-input-btn"', $html);
    assertFalse(str_contains($html, '<div class="file-input-btn">'));

    assertFalse(str_contains($js, "key === 'grading_system'"));
    assertFalse(str_contains($js, 'startMonth >= endMonth'));
    assertContains('startMonth === endMonth', $js);
    assertContains('error.status ?? error.response?.status', $js);
    assertContains('status === 400 || status === 422', $js);

    assertFalse(str_contains($html, 'institution-settings.js?v=20260508'));
    assertContains('institution-settings.js?v=20261130r2', $html);

    $dashboard = (string) file_get_contents($root . '/lms-frontend/admin/dashboard.html');
    assertFalse(str_contains($dashboard, 'institution-settings.js?v=20260508'));
    assertContains('institution-settings.js?v=20261130r2', $dashboard);

    $controller = (string) file_get_contents($root . '/lms-api/src/Controllers/InstitutionController.php');
    assertContains("->max('grading_system', 150)", $controller);

    $schema = (string) file_get_contents($root . '/db/init/01-lms.sql');
    assertContains("`grading_system` varchar(150) DEFAULT 'percentage'", $schema);

    $migration = (string) file_get_contents($root . '/lms-api/migrations/widen_institution_settings_grading_system.php');
    assertContains('MODIFY COLUMN `grading_system` varchar(150)', $migration);
});
