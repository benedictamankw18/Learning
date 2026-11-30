<?php

// fixerMarker: 2026-11-30 assessment-autofill-max-score
declare(strict_types=1);

test('assessment auto-fill always applies the selected item max score', function () {
    $root = dirname(dirname(__DIR__));

    $js = (string) file_get_contents($root . '/lms-frontend/teacher/js/assessments.js');

    assertFalse(str_contains($js, 'if (maxInput && !maxInput.value)'));
    assertContains('const autoMaxScore = Number(item.max_score);', $js);
    assertContains('Number.isFinite(autoMaxScore) && autoMaxScore > 0', $js);
    assertContains('maxInput.value = autoMaxScore;', $js);
    assertContains('restrictScoreInputs({ target: maxInput });', $js);
    assertContains('${group.max_score} marks', $js);

    $dashboard = (string) file_get_contents($root . '/lms-frontend/teacher/dashboard.html');

    assertContains('./js/assessments.js?v=20261130', $dashboard);
});
