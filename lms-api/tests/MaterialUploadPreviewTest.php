<?php

// fixerMarker: 2026-11-29 material-upload-preview-fix
declare(strict_types=1);

test('material upload URLs use the shared API-origin resolver', function () {
    $projectRoot = dirname(dirname(__DIR__));

    $config = (string) file_get_contents($projectRoot . '/lms-frontend/assets/js/config.js');
    assertContains('function resolveMaterialUploadUrl', $config);
    assertContains('getApiAssetOrigin()', $config);
    assertContains('api/upload/', $config);
    assertContains("'uploads/' + path", $config);

    $teacher = (string) file_get_contents($projectRoot . '/lms-frontend/teacher/js/course-materials.js');
    assertFalse(
        str_contains($teacher, "url = /^uploads\\//i.test(normalized) ? ('/' + normalized) : ('/uploads/' + normalized);"),
        'Teacher materials must not build root-relative /uploads/ URLs'
    );
    assertContains('resolveMaterialUploadUrl(', $teacher);

    $student = (string) file_get_contents($projectRoot . '/lms-frontend/student/js/course-materials.js');
    assertSame(
        2,
        substr_count($student, 'return resolveMaterialUploadUrl(raw);'),
        'Student getUrl() and toAbsoluteUploadUrl() should both use the shared resolver'
    );
});

test('teacher course materials expose an inline preview modal', function () {
    $projectRoot = dirname(dirname(__DIR__));

    $html = (string) file_get_contents($projectRoot . '/lms-frontend/teacher/page/course-materials.html');
    assertContains('id="tcmPreviewOverlay"', $html);
    assertContains('id="tcmPreviewTitle"', $html);
    assertContains('id="tcmPreviewBody"', $html);
    assertContains('id="tcmPreviewCloseBtn"', $html);
    assertContains('id="tcmPreviewOpenTabBtn"', $html);
    assertContains('.tcm-preview-frame', $html);

    $js = (string) file_get_contents($projectRoot . '/lms-frontend/teacher/js/course-materials.js');
    assertContains('data-action="preview"', $js);
    assertContains('function isPreviewableMaterial', $js);
    assertContains('function openPreview', $js);
    assertContains('function closePreview', $js);
    assertContains("ext === 'pdf'", $js);
});

test('student PDF preview keeps a timeout fallback with open and download actions', function () {
    $projectRoot = dirname(dirname(__DIR__));
    $js = (string) file_get_contents($projectRoot . '/lms-frontend/student/js/course-materials.js');

    assertContains("descriptor.type === 'pdf'", $js);
    assertContains('PDF preview did not load.', $js);
    assertContains('renderPreviewFallback(material,', $js);
    assertContains('id="scmPreviewOpenTabBtn"', (string) file_get_contents($projectRoot . '/lms-frontend/student/page/course-materials.html'));
    assertContains('id="scmPreviewDownloadBtn"', (string) file_get_contents($projectRoot . '/lms-frontend/student/page/course-materials.html'));
});
