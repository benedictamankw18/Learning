<?php

declare(strict_types=1);

test('Institution settings exposes school email domain and default password defaults', function () {
    $root = dirname(__DIR__);
    $projectRoot = dirname($root);

    $sql = (string) file_get_contents($projectRoot . '/db/init/01-lms.sql');
    assertContains("`school_email_domain` varchar(190) NOT NULL DEFAULT 'gmail.com'", $sql);
    assertContains("`default_user_password` varchar(255) NOT NULL DEFAULT '12345678'", $sql);

    $migration = (string) file_get_contents($root . '/migrations/add_school_email_domain_and_default_password.php');
    assertContains("ADD COLUMN school_email_domain", $migration);
    assertContains("ADD COLUMN default_user_password", $migration);
    assertContains("SHOW COLUMNS FROM institution_settings LIKE :column", $migration);

    $repo = (string) file_get_contents($root . '/src/Repositories/InstitutionRepository.php');
    assertContains("'school_email_domain',", $repo);
    assertContains("'default_user_password',", $repo);

    $controller = (string) file_get_contents($root . '/src/Controllers/InstitutionController.php');
    assertContains('school_email_domain', $controller);
    assertContains('default_user_password', $controller);
    assertContains("ltrim(\$domain, '@')", $controller);

    $html = (string) file_get_contents($projectRoot . '/lms-frontend/admin/page/institution-settings.html');
    $js = (string) file_get_contents($projectRoot . '/lms-frontend/admin/js/institution-settings.js');
    assertContains('id="schoolEmailDomain"', $html);
    assertContains('id="defaultUserPassword"', $html);
    assertContains('toggleDefaultUserPassword', $js);
    assertContains("replace(/^@+/, '')", $js);
});
