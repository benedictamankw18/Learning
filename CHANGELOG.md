<!-- fixerMarker: 2026-11-22 quiz-share-export-results-bank-picker -->
<!-- fixerMarker: 2026-11-23 quiz-timer-autosubmit-fix -->
<!-- fixerMarker: 2026-11-23 quiz-results-csv-total-points -->
<!-- fixerMarker: 2026-11-23 truefalse-result-answer-label -->
<!-- fixerMarker: 2026-11-29 autoassessment-shared-quizzes -->
<!-- fixerMarker: 2026-11-29 material-upload-preview-fix -->
<!-- fixerMarker: 2026-11-29 material-preview-libreoffice -->
<!-- fixerMarker: 2026-11-30 pdf-signed-preview -->
<!-- fixerMarker: 2026-11-30 institution-settings-double-init -->
<!-- fixerMarker: 2026-11-30 grading-system-limit-150 -->
<!-- fixerMarker: 2026-11-30 assessment-autofill-max-score -->
<!-- fixerMarker: 2026-12-11 superadmin-user-edit-institution -->
<!-- fixerMarker: 2026-12-11 teacher-import-employee-id -->
<!-- fixerMarker: 2026-12-11 student-import-class-code -->
<!-- fixerMarker: 2026-12-11 teacher-import-create-order -->
<!-- fixerMarker: 2026-12-14 quiz-pause-questions-per-page -->
<!-- fixerMarker: 2026-12-14 quiz-fullscreen -->
<!-- fixerMarker: 2026-12-14 timetable-time-normalization -->
<!-- fixerMarker: 2026-12-15 quiz-pre-start-briefing -->
<!-- fixerMarker: 2026-12-15 quiz-rich-description -->
<!-- fixerMarker: 2026-12-15 school-email-domain-default-password -->
<!-- fixerMarker: 2026-12-15 csv-auto-credentials -->

# Changelog

## 2026-12-15

- **Quiz pre-start briefing (student):** Clicking Start/Details opens the quiz briefing modal before an attempt begins. The briefing shows the sanitized rich description, attempts allowed/used/left, availability window, duration/points/questions, and status guidance; Start resumes an in-progress attempt when one exists.
- **Quiz rich description:** Teacher quiz descriptions use a lightweight rich-text editor (bold/italic/lists/links/images/video/YouTube-Vimeo embeds, Word-paste cleanup). HTML is sanitized server-side (`App\Utils\HtmlSanitizer`) before storage and sanitized client-side before rendering.
- **Institution user-defaults:** Admin Institution Settings now stores `school_email_domain` (default `gmail.com`) and `default_user_password` (default `12345678`, masked in UI). Values are used when generating missing imported credentials.
- **CSV import auto-credentials:** User/teacher/student imports can generate missing username/email/password. Username format: `firstname.lastname<number>` (e.g. `jane.doe1`). Email format: `firstnamelastname@school_email_domain`. Password uses the institution default password. Import confirms before generation and shows/downloads generated credentials in results.

All notable changes to the Learning LMS are documented here.

## [Unreleased] - 2026-12-14

### Added

- Quiz setting **Can the quiz be paused** (`allow_pause`, default **No**). When **No**, a started attempt cannot be closed or paused until it is submitted; the attempt window shows a blocking notice and a browser `beforeunload` warning guards against accidental page exits. When **Yes**, students can close/pause the attempt window as before.
- Quiz setting **Questions per page** (`questions_per_page`, default **1**, allowed `1-100`). The student attempt view now shows the configured number of questions per page with Previous/Next page navigation, and the question navigator highlights every question on the current page.
- Starting a quiz now requests native browser fullscreen, with an expanded full-viewport modal fallback when fullscreen is denied. Fullscreen is released when the attempt is submitted or closed.
- Additive migrations `lms-api/migrations/add_allow_pause_to_quizzes.php` and `lms-api/migrations/add_questions_per_page_to_quizzes.php`, plus fresh-install columns in `db/init/01-lms.sql`.
- `POST /quiz-submissions/{id}/page` endpoint so paginated **Prevent Going Back** attempts can mark a page as reached before its answers are accepted.

### Changed

- With **Prevent Going Back** enabled, paginated attempts lock page navigation: Previous is disabled, the Next page stays disabled until every question on the current page is answered, and the server still enforces the furthest-position rule.

### Fixed

- Timetable import now normalizes `H:MM` times to `HH:MM` and compares them numerically, so rows like `9:35-10:30` are no longer rejected by string comparison. `admin/js/timetable.js` is cache-busted to `v=20261212`.

## [Unreleased] - 2026-12-11

### Fixed

- Superadmin Edit User no longer sends `institution_id` on update and disables the institution field during edit, fixing `The following fields cannot be updated: institution_id`.
- Teacher import/create now auto-generates a missing `employee_id` server-side (same behavior as Add Teacher). Provided employee IDs still use the same duplicate validation.
- Teacher create now creates the full teacher profile before assigning the teacher role, preventing `assignRole()` auto-profile creation from causing a false `Failed to create teacher profile` error while the teacher was actually created.

### Changed

- Student CSV import template now uses `class_code` instead of `class_id` and includes a reference list of available class codes/class names from the database. The import parser skips commented reference lines, and student create resolves `class_code` to `class_id` (`class_id` is still accepted for backward compatibility).

## [Unreleased] - 2026-11-29

### Fixed

- Auto Assessment now lists shared quizzes for the class they were shared with, as long as the quiz has graded attempts.
- Teacher course-material links now open on the API upload origin instead of the static frontend, fixing `/uploads/...` 404s on port 8082.
- Teacher Course Materials now has an inline Preview popup for PDF, image, and video files.
- Student PDF preview now shows a clear fallback with **Open in New Tab** and **Download** when the embedded viewer never loads. Teacher and student material pages now share one upload URL resolver.
- Student Office documents (DOC/DOCX/PPT/PPTX/XLS/XLSX) now have an inline PDF preview generated by headless LibreOffice in the API container.
- Student and teacher PDF uploads now use the same short-lived signed inline preview URL instead of embedding the raw uploads URL.
- Institution Settings no longer initializes twice; logo/banner buttons use real buttons and no longer trigger duplicate file chooser calls. Validation errors now jump to and focus the first invalid field.
- Institution Settings now saves the full grading-system label: the database column, backend validator, and frontend all allow 150 characters. Cross-year academic years such as September -> June are allowed, and backend 400/422 validation errors map to fields. Both script tags are cache-busted to `v=20261130r2`.
- Teacher Auto Assessment now always applies the selected assignment/quiz max score to the category, even when a max score was already present. Options now show their max score, and `assessments.js` is cache-busted to `v=20261130`.

### Added

- Additive migration `lms-api/migrations/add_material_preview_columns.php` and fresh-install columns for private preview cache metadata.
- Authenticated `POST /api/courses/{courseId}/materials/{materialId}/preview` (and `/class-subjects/...` alias) plus a short-lived signed `GET /api/materials/{materialId}/preview.pdf` stream for iframes.
- Private `material-preview-cache` mount with size limits, conversion timeout, serialized `flock` locking, macro-disabled LibreOffice profile, content-hash cache invalidation, and retry throttling.

### Notes

- Generated and cached PDFs are never exposed under `/uploads`; only five-minute HMAC-signed URLs reach the browser. If conversion/caching fails, PDF and Office files still fall back to **Open in New Tab** / **Download**.

## [Unreleased] - 2026-11-23

### Fixed

- Timer expiry auto-submit no longer shows **“You cannot change an answer after moving to the next question.”** for blank unanswered questions.
- Blank auto-submit answers no longer send the ignored `is_correct: 1` flag. Unanswered questions are still stored as blank, graded as `0`, and counted in the maximum score.
- Quiz results CSV now shows real **Total Points** and **Percentage** instead of `0`; both are derived from the attempt's `max_score`.
- Student result review now shows `true`/`false` instead of the raw `A`/`B` option label for True/False questions. Scoring and question status were already correct.

## [Unreleased] - 2026-11-22

### Added

- Quiz Details **Share** button and popup modal.
  - The popup lists the courses/classes assigned to the teacher as checkboxes.
  - The quiz's original class is shown checked and disabled as **Original class**.
  - Save keeps the popup open and confirms with `Sharing updated.`
  - The popup closes only via **×** or **Cancel**.
- `quiz_shares` table and additive migration `lms-api/migrations/create_quiz_shares.php`.
- `GET /quizzes/{id}/shares` and `PUT /quizzes/{id}/shares` endpoints.
- Shared-class support in:
  - student course quiz listings;
  - quiz detail, question, start, and attempt access checks;
  - activation, deactivation, and deadline notifications;
  - student quiz completion statistics.
- Owner/institution validation so teachers can only share to classes assigned to the quiz owner.
- Continued access for in-progress attempts if a class share is later removed.
- `QuizShareTest.php` covering the sharing schema, routes, authorization, and UI wiring.

### Changed

- Student quiz results now show labelled answers from the immutable served options, for example `Your Answer: A. Dog` and `Correct Answer: D. Cat`.
- The production fresh-install runbook now includes the quiz sharing migration command.

### Fixed

- PDF question export images in Docker were blocked by missing CORS headers on Apache's `/uploads/` alias.
- Removed explicit `cache: 'no-store'` from question image fetches that forced an unnecessary CORS preflight.
- Added an error log with the exact image URL when an image cannot be added to the PDF export.
- **Link Question from Bank** picker now stays open after linking, for both **From Bank** and **Link existing**. The picker refreshes both lists so linked questions show **In quiz**, and it closes only via its close button.

### Notes

- No commit was made for these changes.
- Existing production volumes must run `php migrations/create_quiz_shares.php` after rebuilding the API container.
