<?php

// fixerMarker: 2026-11-22 quiz-share-export-results-bank-picker
// fixerMarker: 2026-11-23 quiz-results-csv-total-points
// fixerMarker: 2026-11-23 truefalse-result-answer-label
// fixerMarker: 2026-11-29 material-upload-preview-fix
// fixerMarker: 2026-11-29 material-preview-libreoffice
// fixerMarker: 2026-11-30 pdf-signed-preview
// fixerMarker: 2026-11-30 institution-settings-double-init
// fixerMarker: 2026-11-30 grading-system-limit-150
// fixerMarker: 2026-11-30 assessment-autofill-max-score
/**
 * Standalone test runner for the LMS API.
 *
 * Usage:
 *   php lms-api/tests/run.php
 *   php lms-api/tests/run.php --db-host=localhost --db-user=root --db-pass=
 *
 * Exit code 0 means every test passed or skipped. Exit code 1 means at least
 * one test failed.
 */

declare(strict_types=1);

require_once __DIR__ . '/bootstrap.php';

require_once __DIR__ . '/AccessControlTest.php';
require_once __DIR__ . '/RoleMiddlewareTest.php';
require_once __DIR__ . '/InstitutionIsolationTest.php';
require_once __DIR__ . '/JwtConfigTest.php';
require_once __DIR__ . '/RefreshTokenRotationTest.php';
require_once __DIR__ . '/QuizShuffleTest.php';
require_once __DIR__ . '/QuizBacktrackingTest.php';
require_once __DIR__ . '/QuizPausePaginationTest.php';
require_once __DIR__ . '/QuizAvailabilityTest.php';
require_once __DIR__ . '/QuizShareTest.php';
require_once __DIR__ . '/MaterialUploadPreviewTest.php';
require_once __DIR__ . '/MaterialPreviewTest.php';
require_once __DIR__ . '/QuizResultsExportTest.php';
require_once __DIR__ . '/QuizResultReviewTest.php';
require_once __DIR__ . '/QuestionCsvTest.php';
require_once __DIR__ . '/QuestionBankSchemaTest.php';
require_once __DIR__ . '/QuestionBankTest.php';
require_once __DIR__ . '/QuestionBankMetadataTest.php';
require_once __DIR__ . '/StudentIdTest.php';
require_once __DIR__ . '/InstitutionSettingsTest.php';
require_once __DIR__ . '/InstitutionSettingsDefaultsTest.php';
require_once __DIR__ . '/MfaTest.php';
require_once __DIR__ . '/AssessmentAutoFillTest.php';
require_once __DIR__ . '/QuizDescriptionSanitizerTest.php';
require_once __DIR__ . '/CredentialGeneratorTest.php';
require_once __DIR__ . '/QuizPreStartBriefingTest.php';
require_once __DIR__ . '/StaticChecksTest.php';
require_once __DIR__ . '/NotificationPreferenceTest.php';
require_once __DIR__ . '/FeatureRegistrationTest.php';
require_once __DIR__ . '/SystemSettingsTest.php';
require_once __DIR__ . '/ActiveSessionsTest.php';
require_once __DIR__ . '/InstitutionStatusAuthTest.php';
require_once __DIR__ . '/SubscriptionManagementTest.php';
require_once __DIR__ . '/EventEmailServiceTest.php';
require_once __DIR__ . '/SelfRegistrationAdminVerifyTest.php';
require_once __DIR__ . '/DatabaseManagementTest.php';

exit(runTests());
