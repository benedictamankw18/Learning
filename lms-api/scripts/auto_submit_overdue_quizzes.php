<?php
/**
 * Auto-submit in-progress quiz attempts whose Time Due (quiz end_date) has passed.
 *
 * Usage:
 *   php scripts/auto_submit_overdue_quizzes.php
 */

declare(strict_types=1);

require_once __DIR__ . '/../vendor/autoload.php';

$envFile = __DIR__ . '/../.env';
if (file_exists($envFile)) {
    $lines = file($envFile, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
    foreach ($lines as $line) {
        if (strpos($line, '=') && !strpos($line, '#')) {
            [$key, $value] = explode('=', $line, 2);
            $_ENV[trim($key)] = trim($value);
        }
    }
}

use App\Repositories\QuizRepository;

try {
    $repo = new QuizRepository();
    $ids = $repo->getOverdueInProgressSubmissionIds();
    $submitted = 0;

    foreach ($ids as $id) {
        $id = (int) $id;
        if ($id <= 0) {
            continue;
        }
        try {
            if ($repo->autoSubmitOverdueSubmission($id)) {
                $submitted++;
                echo "Auto-submitted submission {$id}\n";
            }
        } catch (Throwable $e) {
            echo "Failed submission {$id}: {$e->getMessage()}\n";
        }
    }

    echo "Done. Overdue in-progress: " . count($ids) . ", auto-submitted: {$submitted}\n";
    exit(0);
} catch (Throwable $e) {
    echo "Error: {$e->getMessage()}\n";
    exit(1);
}
