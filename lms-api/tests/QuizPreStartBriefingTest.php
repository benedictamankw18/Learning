<?php

declare(strict_types=1);

test('Student quiz briefing shows description and routes start through the detail modal', function () {
    $root = dirname(__DIR__);
    $projectRoot = dirname($root);

    $html = (string) file_get_contents($projectRoot . '/lms-frontend/student/page/quizzes.html');
    $js = (string) file_get_contents($projectRoot . '/lms-frontend/student/js/quizzes.js');

    assertContains('id="sqDetailDescription"', $html);
    assertContains('Review the quiz details below, then start when you are ready.', $html);
    assertContains('sq-brief-desc', $html);

    assertContains("detailDescription: document.getElementById('sqDetailDescription')", $js);
    assertContains('function openBriefing(quiz)', $js);
    assertContains("if (action === 'details' || action === 'start') {", $js);
    assertContains('openBriefing(quiz);', $js);
    assertContains('window.LMSSanitize.html(raw)', $js);
    assertContains('startQuiz(S.selectedQuiz, resumeId > 0 ? resumeId : undefined)', $js);
});

test('Teacher quiz editor and sanitizer are wired', function () {
    $root = dirname(__DIR__);
    $projectRoot = dirname($root);

    $page = (string) file_get_contents($projectRoot . '/lms-frontend/teacher/page/quizzes.html');
    $js = (string) file_get_contents($projectRoot . '/lms-frontend/teacher/js/quizzes.js');
    $editor = (string) file_get_contents($projectRoot . '/lms-frontend/teacher/js/quiz-description-editor.js');
    $dashboard = (string) file_get_contents($projectRoot . '/lms-frontend/teacher/dashboard.html');
    $controller = (string) file_get_contents($root . '/src/Controllers/QuizController.php');

    assertContains('id="quizDescription"', $page);
    assertContains("var EDITOR_ID = 'quizDescription'", $editor);
    assertContains('quiz-description-editor.js', $dashboard);
    assertContains('assets/js/sanitize.js', $dashboard);
    assertContains('window.QuizDescriptionEditor.getHtml()', $js);
    assertContains('window.QuizDescriptionEditor.setHtml', $js);
    assertContains('HtmlSanitizer::clean', $controller);
});
