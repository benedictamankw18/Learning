<?php

// fixerMarker: 2026-11-29 material-preview-libreoffice
// fixerMarker: 2026-11-30 pdf-signed-preview
declare(strict_types=1);

test('LibreOffice image and private cache are configured', function () {
    $root = dirname(dirname(__DIR__));

    $dockerfile = (string) file_get_contents($root . '/lms-api/Dockerfile');
    assertContains('libreoffice-writer', $dockerfile);
    assertContains('libreoffice-calc', $dockerfile);
    assertContains('libreoffice-impress', $dockerfile);
    assertContains('fonts-dejavu', $dockerfile);
    assertContains('fonts-liberation', $dockerfile);
    assertContains('/var/www/html/material-preview-cache', $dockerfile);
    assertContains('Require all denied', $dockerfile);

    $localCompose = (string) file_get_contents($root . '/docker-compose.yml');
    $productionCompose = (string) file_get_contents(
        $root . '/deployment/learning-production/compose/docker-compose.production.yml'
    );
    assertContains('./lms-api/material-preview-cache:/var/www/html/material-preview-cache', $localCompose);
    assertContains('./lms-api/material-preview-cache:/var/www/html/material-preview-cache', $productionCompose);

    $gitignore = (string) file_get_contents($root . '/.gitignore');
    assertContains('lms-api/material-preview-cache/', $gitignore);
});

test('material preview schema migration is additive and present in fresh installs', function () {
    $root = dirname(dirname(__DIR__));

    $migration = (string) file_get_contents($root . '/lms-api/migrations/add_material_preview_columns.php');
    foreach (['preview_pdf_path', 'preview_generated_at', 'preview_source_path', 'preview_attempted_at'] as $column) {
        assertContains($column, $migration);
    }
    assertContains('ADD COLUMN', $migration);
    assertContains('INFORMATION_SCHEMA.COLUMNS', $migration);

    $initSql = (string) file_get_contents($root . '/db/init/01-lms.sql');
    foreach (['preview_pdf_path', 'preview_generated_at', 'preview_source_path', 'preview_attempted_at'] as $column) {
        assertContains('`' . $column . '`', $initSql);
    }
});

test('database has the material preview columns when migrated', function () {
    $pdo = testDatabase();
    if ($pdo === null || !testTableExists($pdo, 'course_materials')) {
        skip('Local database is unavailable or course_materials has not been migrated.');
    }

    $stmt = $pdo->query("SHOW COLUMNS FROM `course_materials`");
    $columns = [];
    foreach ($stmt->fetchAll(PDO::FETCH_ASSOC) as $row) {
        $columns[] = (string) ($row['Field'] ?? '');
    }

    foreach (['preview_pdf_path', 'preview_generated_at', 'preview_source_path', 'preview_attempted_at'] as $column) {
        assertTrue(in_array($column, $columns, true), "Missing column {$column}");
    }
});

test('preview prepare and signed stream routes are registered', function () {
    $routes = (string) file_get_contents(dirname(dirname(__DIR__)) . '/lms-api/src/Routes/api.php');

    assertContains("POST /class-subjects/{courseId}/materials/{materialId}/preview", $routes);
    assertContains("POST /courses/{courseId}/materials/{materialId}/preview", $routes);
    assertContains("GET /materials/{materialId}/preview.pdf", $routes);
    assertContains("'method' => 'streamMaterialPreview', 'auth' => false", $routes);
});

test('controller generates signed URLs without exposing cache paths', function () {
    $controller = (string) file_get_contents(dirname(dirname(__DIR__)) . '/lms-api/src/Controllers/ClassSubjectController.php');

    assertContains('function prepareMaterialPreview(array $user, int $courseId, int $materialId)', $controller);
    assertContains('function streamMaterialPreview(int $materialId)', $controller);
    assertContains('unset(', $controller);
    assertContains("\$material['preview_pdf_path']", $controller);
    assertContains('isPreviewableMaterial(', $controller);
    assertContains('signedPreviewUrl(', $controller);
    assertContains('verifyToken(', $controller);
    assertContains('isStudentEnrolledInCourse(', $controller);
    assertContains('X-Content-Type-Options: nosniff', $controller);
});

test('conversion service enforces size, timeout, locking, and macro policy', function () {
    $service = (string) file_get_contents(dirname(dirname(__DIR__)) . '/lms-api/src/Services/MaterialPreviewService.php');

    assertContains('MATERIAL_PREVIEW_MAX_BYTES', $service);
    assertContains('MATERIAL_PREVIEW_TIMEOUT_SECONDS', $service);
    assertContains('flock($lock, LOCK_EX)', $service);
    assertContains('proc_open($command', $service);
    assertContains('MacroSecurityLevel', $service);
    assertContains('hash_equals', $service);
    assertContains('base64UrlEncode', $service);
    assertContains('function isRecentAttempt', $service);
    assertContains('function isPdfMaterial', $service);
    assertContains('function isPreviewableMaterial', $service);
    assertContains('function ensureCachedPdf', $service);

    $repository = (string) file_get_contents(dirname(dirname(__DIR__)) . '/lms-api/src/Repositories/ClassSubjectRepository.php');
    assertContains('function saveMaterialPreview', $repository);
    assertContains('function markMaterialPreviewAttempted', $repository);
    assertContains('function clearMaterialPreview', $repository);
});

test('signed preview tokens verify, bind to the material, and expire safely', function () {
    $service = new \App\Services\MaterialPreviewService();
    $signed = $service->signedPreviewUrl(12, 3, 4, 2, '2/12/abc123.pdf');

    assertContains('/api/materials/12/preview.pdf?token=', $signed['preview_pdf_url']);
    assertTrue($signed['expires_at'] > time(), 'Token expiry must be in the future.');

    $query = parse_url($signed['preview_pdf_url'], PHP_URL_QUERY);
    parse_str((string) $query, $parts);
    $token = (string) ($parts['token'] ?? '');
    assertFalse($token === '', 'Signed URL must contain a token.');

    $claims = $service->verifyToken($token);
    assertNotNull($claims);
    assertSame(12, (int) ($claims['material_id'] ?? 0));
    assertSame(4, (int) ($claims['user_id'] ?? 0));
    assertTrue($service->tokenMatches($claims, 12, 3, 2, '2/12/abc123.pdf'));
    assertFalse($service->tokenMatches($claims, 12, 3, 2, '2/12/other.pdf'));

    $tampered = substr($token, 0, -1) . ($token[strlen($token) - 1] === 'A' ? 'B' : 'A');
    assertSame(null, $service->verifyToken($tampered));
});

test('preview path resolution rejects traversal and recognizes previewable files', function () {
    $service = new \App\Services\MaterialPreviewService();

    assertSame(null, $service->resolveSourcePath('../.env', 2));
    assertSame(null, $service->resolveCachePath('../../.env'));
    assertTrue($service->isOfficeMaterial(['file_path' => '2/materials/test.docx', 'file_name' => 'test.docx']));
    assertFalse($service->isOfficeMaterial(['file_path' => '2/materials/test.pdf', 'file_name' => 'test.pdf']));
    assertTrue($service->isPdfMaterial(['file_path' => '2/materials/test.pdf', 'file_name' => 'test.pdf']));
    assertTrue($service->isPreviewableMaterial(['file_path' => '2/materials/test.pdf', 'file_name' => 'test.pdf']));
    assertFalse($service->isPreviewableMaterial(['file_path' => '2/materials/test.txt', 'file_name' => 'test.txt']));
});

test('student UI refreshes signed preview URLs through the prepare endpoint', function () {
    $root = dirname(dirname(__DIR__));

    $api = (string) file_get_contents($root . '/lms-frontend/assets/js/api.js');
    assertContains(
        "prepareMaterialPreview: (courseId, materialId) => API.post(`/api/courses/\${courseId}/materials/\${materialId}/preview`)",
        $api
    );

    $student = (string) file_get_contents($root . '/lms-frontend/student/js/course-materials.js');
    assertContains('CourseContentAPI.prepareMaterialPreview(', $student);
    assertContains("type: 'office-pending'", $student);
    assertContains("type: 'pdf-pending'", $student);
    assertContains('function isPdfMaterialFile', $student);
    assertContains('function requiresPreparedPreview', $student);
    assertContains('renderPreviewLoading(', $student);
    assertContains('preview_pdf_url: row.preview_pdf_url ||', $student);
    assertFalse(str_contains($student, 'row.preview_pdf_path'));
});

test('teacher UI refreshes signed PDF preview URLs', function () {
    $teacher = (string) file_get_contents(dirname(dirname(__DIR__)) . '/lms-frontend/teacher/js/course-materials.js');

    assertContains('CourseContentAPI.prepareMaterialPreview(', $teacher);
    assertContains('renderTeacherPreviewLoading(', $teacher);
    assertContains('preview_pdf_url: row.preview_pdf_url ||', $teacher);
});
