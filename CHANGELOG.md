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
<!-- fixerMarker: 2026-12-14 institution-credential-card-branding -->
<!-- fixerMarker: 2026-12-15 quiz-pre-start-briefing -->
<!-- fixerMarker: 2026-12-15 quiz-rich-description -->
<!-- fixerMarker: 2026-12-15 school-email-domain-default-password -->
<!-- fixerMarker: 2026-12-15 csv-auto-credentials -->
<!-- fixerMarker: 2026-12-15 admin-global-search -->
<!-- fixerMarker: 2026-12-15 quiz-session-policy -->
<!-- fixerMarker: 2026-12-16 messaging-lock-chat-moderation -->
<!-- fixerMarker: 2026-12-17 printable-grid-timetable -->
<!-- fixerMarker: 2026-12-24 resend-email-driver -->
<!-- fixerMarker: 2026-12-24 institution-banner-branding -->
<!-- fixerMarker: 2026-12-24 teacher-subject-banners -->
<!-- fixerMarker: 2026-12-24 fresh-install-sql-migration-parity -->
<!-- fixerMarker: 2026-12-25 active-sessions-notification-preferences -->

# Changelog

## 2026-12-27

### Added

- **Manual admin email verification:** institution admins and super admins can verify self-registered users whose email verification is pending. Added `POST /api/users/{uuid}/verify-email` and `POST /api/superadmin/users/{uuid}/verify-email`, `UserRepository::markEmailVerified()` (sets `is_email_verified = 1` and clears verification token fields), `admin_email_verified` activity logging, and **Verify Email** actions plus **Email unverified** badges in both admin and super admin user tables. Institution admins remain scoped by `AccessControl::canManageUser()`; super admins may verify users of any role.
- **Role-specific public registration:** redesigned `auth/register.html` to match the login styling with a two-step institution/role check, password visibility toggles, confirmed passwords, and required-field markers. Added `POST /api/auth/register/options` and role-aware `POST /api/auth/register` handling for student and parent self-registration, including auto-generated student usernames/IDs, optional class assignment, parent occupation and communication preferences, and exact-match student linking (Student ID number + student email). Parent records auto-created by role assignment are now enriched instead of triggering a duplicate-key error.

### Fixed

- **Institution Settings Date/Time Format:** enabled and normalized legacy date/time format values (`Y-m-d` → `YYYY-MM-DD`, `H:i:s` → `24`) through the shared date/time formatters and settings save/load paths.

## 2026-12-25

### Added

- **Active Sessions management:** access tokens now carry the refresh session ID (`sid`); `AuthMiddleware` revokes access immediately when that session is revoked (legacy tokens without `sid` remain accepted). Added `GET /api/auth/sessions`, `DELETE /api/auth/sessions/{id}`, and `POST /api/auth/sessions/revoke-others`, plus `RefreshTokenRepository` session listing/revocation helpers. Password changes now revoke other devices while keeping the current session signed in.
- **Active Sessions UI:** shared `lms-frontend/assets/js/active-sessions.js` wired into all four role dashboards and profile pages (including a new parent **Active Sessions** tab), showing the Current Session ("Active now" / "Current") plus other signed-in devices with per-device **Sign Out** and **Sign Out All Other Sessions**.
- **Per-user notification preferences:** `user_notification_preferences` (10 toggle columns) in `db/init/01-lms.sql` and additive migration `create_user_notification_preferences_table.php`, repository, `GET/PUT /api/notification-preferences`, and toggle controls in all four role My Profile pages.
- **Desktop notifications:** browser pop-up alerts while the portal is open, gated on the `desktop_enabled` preference, an authenticated session, and granted browser permission; denied/unsupported permission reverts the toggle.
- **Event email alerts:** `EventEmailService` dispatches best-effort emails from `NotificationRepository::create()` respecting `system_settings.enable_email_notifications`, `EmailService::isEnabled()`, per-user `email_enabled` and category toggles, and `parents.prefers_email_notifications`. Assignment submissions notify the course teacher; the end-of-day attendance reminder worker respects the same switches. Transactional account/security emails are unaffected.
- **Optional public registration and email verification:** `POST /api/auth/register` is available for `parent` and `student` roles only when enabled by `system_settings.allow_registration` and the corresponding institution feature flag; verification and resend endpoints plus additive migrations are included.

## 2026-12-24

### Added

- **Fresh-install SQL parity:** `db/init/01-lms.sql` now includes the schema from all `lms-api/migrations/*.php` and `db/init/03`–`06`: `teacher_subject_banners`, `refresh_tokens`, the teacher-private question bank tables (`questions`, `question_bank_options`, `quiz_question_links`, `question_categories`, `question_topics`, `question_versions`), and `quiz_submission_questions.locked_answer` / `answer_locked`. Standalone migration scripts are kept for upgrading existing databases.
- **Resend HTTPS email driver:** `EmailService` now supports `MAIL_DRIVER=resend`, sending through `https://api.resend.com/emails` when outbound SMTP ports (`25/465/587`) are blocked by hosting. Uses `RESEND_API_KEY` (or existing `MAIL_PASSWORD`) and a verified `MAIL_FROM_ADDRESS`; documented in `.env.example` and configured in `lms-api/.env.docker`. `testConnection()` verifies the key via the Resend domains endpoint. No secret values are stored in the repository documentation.
- **Teacher per-subject banners:** additive migration `lms-api/migrations/add_teacher_subject_banners_table.php` (`teacher_subject_banners`, unique per `institution_id + teacher_id + subject_id`); `GET/POST /api/teacher/subject-banners`, `DELETE /api/teacher/subject-banners/{subjectId}`, and read-only institution-scoped `GET /api/subject-banners`. Teacher My-Subjects cards and detail modal now offer **Set/Change Banner** (upload via existing file upload endpoint, then save) and **Remove Banner**.
- **Student subject banners:** Student My-Subjects cards and detail modal resolve a subject banner as the assigned teacher's custom banner (`teacher_id + subject_id`), else the institution banner, else the GES fallback. `teacher_id` is carried through `aggregateSubjects()` and `GET /api/subject-banners` is institution-scoped and read-only.
- **Dashboard institution branding:** shared `lms-frontend/assets/js/institution-banner.js` renders the institution `banner_url` on the existing `.welcome-banner` of admin, teacher, student, and parent dashboards with a role-specific own-units overlay, institution `logo_url`, and GES fallback (`http://localhost:8082/assets/img/ghana-education-service.png`).

### Changed

- Asset URL resolution now serves `/assets/...` and the GES fallback from the frontend origin (`8082` locally) and `/uploads/...` from the API origin (`8081`), including rewriting previously saved `http://localhost:8081/assets/...` URLs.
- Admin Institution Settings banner preview and hint specify `1200x300px`; teacher assessment screens continue using `logo_url` unchanged.

### Fixed

- Banner settings load now calls the real `GET /api/institutions/{id}/settings` endpoint and unwraps the nested `response.data.data`, with identifier fallbacks from `sessionStorage`/`localStorage` `institutionUUID`. Previously an undefined endpoint constant caused fallback-only banners.
- Teacher banner save 403 **"You are not assigned to this subject"**: `setMySubjectBanner()` now validates via institution-scoped `canTeachSubject()`, accepting both legacy `teacher_subjects` rows and actual course assignments in `class_subjects.teacher_id` (which the teacher My-Subjects UI uses). Admin `teacher_subjects` CRUD validation is unchanged.
- `GET /api/teachers/{uuid}/subjects` 404 **"Endpoint not found"**: route parameter renamed from `{teacherId}` (digits-only in the router) to `{uuid}`, and `getTeacherSubjects()` parameter aligned, so teacher UUIDs resolve and `loadSubjectMeta()` no longer fails.
- Admin Institution Settings preview URLs fixed for static/upload assets.

## 2026-12-17

### Added

- Classic printable grid timetable export by class, teacher, or room, with `colspan`/`rowspan` handling, clash/unplaced-lesson flags, and `@media print` styling in `admin/page/timetable.html` and `teacher/page/timetable.html`. Legacy list PDF export is retained.

### Fixed

- Timetable time parsing hardened.

## 2026-12-16

### Added

- Institution **messages_locked** setting (`add_messages_locked_to_institution_settings.php`), API guards, chat room/message moderation block fields (`add_chat_moderation_block_fields.php`, `is_blocked`, `blocked_at`, `blocked_by`), and admin block/unblock endpoints. Chat reports now notify institution admins server-side.

### Changed

- Messages page shows a locked overlay immediately and disables message actions when chat is locked.
- Blocked-chat notice is shown and composer controls are hidden for blocked rooms; backend send/block errors are surfaced instead of a generic send failure.
- Admin moderation deep-link for reported chats includes room details in reports.

## 2026-12-15

- **Quiz pre-start briefing (student):** Clicking Start/Details opens the quiz briefing modal before an attempt begins. The briefing shows the sanitized rich description, attempts allowed/used/left, availability window, duration/points/questions, and status guidance; Start resumes an in-progress attempt when one exists.
- **Quiz rich description:** Teacher quiz descriptions use a lightweight rich-text editor (bold/italic/lists/links/images/video/YouTube-Vimeo embeds, Word-paste cleanup). HTML is sanitized server-side (`App\Utils\HtmlSanitizer`) before storage and sanitized client-side before rendering.
- **Institution user-defaults:** Admin Institution Settings now stores `school_email_domain` (default `gmail.com`) and `default_user_password` (default `12345678`, masked in UI). Values are used when generating missing imported credentials.
- **CSV import auto-credentials:** User/teacher/student imports can generate missing username/email/password. Username format: `firstname.lastname<number>` (e.g. `jane.doe1`). Email format: `firstnamelastname@school_email_domain`. Password uses the institution default password. Import confirms before generation and shows/downloads generated credentials in results.
- **Admin global search:** Dropdown search across admin pages and record providers (students, teachers, users, parents, subjects, classes, programs, assessments, academic years, grade levels, semesters, grade management, announcements, events, institution settings), with `search`/`limit` support, pending-search prefill, and fixed API search parameter binding for users.
- **Session/token policy:** Example JWT access expiry set to `10800` seconds (3 hours) with a 150-minute frontend refresh interval; idle auto-logout is skipped while a student quiz attempt is active.
- Updated favicon.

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

### Added

- Self-hosted TinyMCE (`lms-frontend/assets/vendor/tinymce/`) replaces the quiz description editor, removing the external CDN dependency.

### Changed

- Printable admin credential cards now use institution branding (`bgLogo` / institution logo) and updated login branding assets.
- Student quiz navigator compacted and student grades theme lightened.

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
