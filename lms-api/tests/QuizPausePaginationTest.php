<?php

// fixerMarker: 2026-12-14 quiz-pause-questions-per-page
declare(strict_types=1);

use App\Config\Database;
use App\Repositories\QuizRepository;
use App\Utils\Validator;

/**
 * The "Can the quiz be paused" and "Questions per page" quiz settings.
 *
 * allow_pause controls whether a started attempt may be closed/paused.
 * questions_per_page groups attempt questions into pages; a value of 1 keeps
 * the original one-question-at-a-time behaviour.
 */
test('Pause and pagination settings are wired through schema, API and UI', function () {
    $root = dirname(__DIR__);
    $projectRoot = dirname($root);

    $schema = (string) file_get_contents($projectRoot . '/db/init/01-lms.sql');
    assertContains('allow_pause', $schema, 'The canonical schema must define the pause setting');
    assertContains('questions_per_page', $schema, 'The canonical schema must define the pagination setting');

    assertTrue(
        file_exists($root . '/migrations/add_allow_pause_to_quizzes.php'),
        'Existing databases need an additive allow_pause migration'
    );
    assertTrue(
        file_exists($root . '/migrations/add_questions_per_page_to_quizzes.php'),
        'Existing databases need an additive questions_per_page migration'
    );

    $repository = (string) file_get_contents($root . '/src/Repositories/QuizRepository.php');
    assertContains("'allow_pause'", $repository, 'Create/update must persist the pause setting');
    assertContains("'questions_per_page'", $repository, 'Create/update must persist the pagination setting');
    assertContains('advanceSubmissionFurthest', $repository, 'Paginated locked attempts need a page advance');

    $controller = (string) file_get_contents($root . '/src/Controllers/QuizController.php');
    assertContains("->numeric('allow_pause')", $controller);
    assertContains("->numeric('questions_per_page')", $controller);
    assertContains(
        "'allow_pause' => !empty(\$quiz['allow_pause']) ? 1 : 0",
        $controller,
        'Attempt payloads must expose the pause setting'
    );
    assertContains(
        "'questions_per_page' => max(1, (int) (\$quiz['questions_per_page'] ?? 1))",
        $controller,
        'Attempt payloads must expose the page size'
    );
    assertContains('advanceSubmissionPage', $controller, 'The page endpoint must exist');

    $routes = (string) file_get_contents($root . '/src/Routes/api.php');
    assertContains('POST /quiz-submissions/{id}/page', $routes);

    $teacherPage = (string) file_get_contents($projectRoot . '/lms-frontend/teacher/page/quizzes.html');
    assertContains('quizAllowPause', $teacherPage, 'Teachers need a pause control');
    assertContains('Can the quiz be paused', $teacherPage);
    assertContains('quizQuestionsPerPage', $teacherPage, 'Teachers need a questions-per-page control');

    $teacherJs = (string) file_get_contents($projectRoot . '/lms-frontend/teacher/js/quizzes.js');
    assertContains('allow_pause:', $teacherJs, 'The pause setting must be sent on save');
    assertContains('questions_per_page:', $teacherJs, 'The page size must be sent on save');

    $studentJs = (string) file_get_contents($projectRoot . '/lms-frontend/student/js/quizzes.js');
    assertContains('allowPause', $studentJs);
    assertContains('perPage', $studentJs);
    assertContains('renderQuestionPage', $studentJs);
    assertContains('quiz cannot be closed or paused', $studentJs);
    assertContains('enterQuizFullscreen', $studentJs, 'Starting a quiz must enter fullscreen');
    assertContains('advancePage', $studentJs, 'Paginated locked attempts must mark the page reached');

    $studentPage = (string) file_get_contents($projectRoot . '/lms-frontend/student/page/quizzes.html');
    assertContains('id="sqQuestionPage"', $studentPage);
    assertContains('sq-maximized', $studentPage, 'The fullscreen fallback must exist');

    $apiJs = (string) file_get_contents($projectRoot . '/lms-frontend/assets/js/api.js');
    assertContains('advancePage', $apiJs);
});

test('Pagination disables Next on locked pages and caps the server page advance', function () {
    $root = dirname(__DIR__);
    $projectRoot = dirname($root);

    $studentJs = (string) file_get_contents($projectRoot . '/lms-frontend/student/js/quizzes.js');
    assertContains('function updatePageButtons', $studentJs);
    assertContains(
        'pageIncomplete',
        $studentJs,
        'A locked page must disable Next until every question is answered'
    );
    assertContains(
        'function recordPageProgress',
        $studentJs,
        'Page turns must report progress to the server'
    );
    assertContains(
        'S.take = null;',
        $studentJs,
        'Ending or closing an attempt must clear the pause guard state'
    );
    assertContains(
        'window.__sqBeforeUnloadBound',
        $studentJs,
        'The beforeunload guard must only be registered once per window'
    );

    $controller = (string) file_get_contents($root . '/src/Controllers/QuizController.php');
    assertContains(
        '$maxReachable = min($lastPosition, $currentFurthest + $perPage)',
        $controller,
        'The page endpoint must not let a client jump past one page'
    );
    assertContains(
        'Question navigation is disabled for this quiz',
        $controller,
        'Rejected page jumps must return the locked-navigation error'
    );
});

test('Pause and pagination columns exist with safe defaults', function () {
    $pdo = testDatabase();
    if (!$pdo) {
        skip('database is not reachable');
    }

    $pause = $pdo->query("SHOW COLUMNS FROM quizzes LIKE 'allow_pause'")->fetch(PDO::FETCH_ASSOC);
    if (!$pause) {
        skip('run migrations/add_allow_pause_to_quizzes.php');
    }
    assertSame('0', (string) $pause['Default'], 'Pausing must be off unless the teacher enables it');
    assertSame('NO', strtoupper((string) $pause['Null']), 'allow_pause must be NOT NULL');

    $perPage = $pdo->query("SHOW COLUMNS FROM quizzes LIKE 'questions_per_page'")->fetch(PDO::FETCH_ASSOC);
    if (!$perPage) {
        skip('run migrations/add_questions_per_page_to_quizzes.php');
    }
    assertSame('1', (string) $perPage['Default'], 'One question per page preserves the old behaviour');
    assertSame('NO', strtoupper((string) $perPage['Null']), 'questions_per_page must be NOT NULL');
});

test('Pause and pagination settings persist through quiz create and update', function () {
    $pdo = testDatabase();
    if (!$pdo) {
        skip('database is not reachable');
    }

    $pause = $pdo->query("SHOW COLUMNS FROM quizzes LIKE 'allow_pause'")->fetch(PDO::FETCH_ASSOC);
    $perPage = $pdo->query("SHOW COLUMNS FROM quizzes LIKE 'questions_per_page'")->fetch(PDO::FETCH_ASSOC);
    if (!$pause || !$perPage) {
        skip('run the pause and questions-per-page migrations');
    }

    $courseId = (int) $pdo->query("SELECT course_id FROM class_subjects ORDER BY course_id ASC LIMIT 1")
        ->fetchColumn();
    if ($courseId <= 0) {
        skip('no course exists to attach a quiz to');
    }

    $db = Database::getInstance()->getConnection();
    $repo = new QuizRepository();

    $db->beginTransaction();

    try {
        $quizId = $repo->create([
            'course_id' => $courseId,
            'title' => 'Pause and pagination test quiz',
            'duration_minutes' => 10,
        ]);

        $created = $repo->findById($quizId);
        assertNotNull($created);
        assertSame(0, (int) $created['allow_pause'], 'Omitting the setting must keep pausing off');
        assertSame(1, (int) $created['questions_per_page'], 'Omitting the setting must keep one per page');

        assertTrue($repo->update($quizId, ['allow_pause' => 1, 'questions_per_page' => 5]));
        $updated = $repo->findById($quizId);
        assertSame(1, (int) $updated['allow_pause'], 'The pause setting must persist');
        assertSame(5, (int) $updated['questions_per_page'], 'The page size must persist');

        assertTrue($repo->update($quizId, ['allow_pause' => 0, 'questions_per_page' => 1]));
        $restored = $repo->findById($quizId);
        assertSame(0, (int) $restored['allow_pause'], 'The pause setting must be switchable back off');
        assertSame(1, (int) $restored['questions_per_page'], 'The page size must be switchable back to one');
    } finally {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
    }
});

test('Pause and pagination settings reject non-numeric input', function () {
    foreach (['allow_pause', 'questions_per_page'] as $field) {
        $invalid = new Validator([$field => 'yes']);
        $invalid->numeric($field);
        assertTrue($invalid->fails(), $field . ' must reject non-numeric input');
        assertContains($field, implode(' ', array_keys($invalid->getErrors())));

        $valid = new Validator([$field => 1]);
        $valid->numeric($field);
        assertFalse($valid->fails(), $field . ' must accept numeric input');
    }
});
