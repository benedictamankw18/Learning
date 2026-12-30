<?php

namespace App\Controllers;

use App\Repositories\AssignmentRepository;
use App\Repositories\ClassSubjectRepository;
use App\Repositories\ParentRepository;
use App\Repositories\ParentStudentRepository;
use App\Repositories\StudentRepository;
use App\Repositories\NotificationRepository;
use App\Utils\Response;
use App\Utils\Validator;
use App\Utils\UuidHelper;
use App\Middleware\RoleMiddleware;
use App\Security\AccessControl;
use DateTime;
use Exception;

class AssignmentController
{
    private function normalizeDateTime(?string $value): ?string
    {
        if ($value === null) {
            return null;
        }
        $value = trim((string) $value);
        if ($value === '') {
            return null;
        }
        try {
            $dt = new DateTime($value);
            return $dt->format('Y-m-d H:i:s');
        } catch (Exception $e) {
            return null;
        }
    }
    private AssignmentRepository $repo;
    private ClassSubjectRepository $courseRepo;
    private ParentRepository $parentRepo;
    private ParentStudentRepository $parentStudentRepo;
    private StudentRepository $studentRepo;

    private NotificationRepository $notificationRepo;

    public function __construct()
    {
        $this->repo = new AssignmentRepository();
        $this->courseRepo = new ClassSubjectRepository();
        $this->parentRepo = new ParentRepository();
        $this->parentStudentRepo = new ParentStudentRepository();
        $this->studentRepo = new StudentRepository();
                $this->notificationRepo = new NotificationRepository();
        }

    /**
     * Validate a client-supplied upload reference for an assignment.
     *
     * New uploads are stored as "<institution_id>/<category>/<filename>".
     * Legacy flat paths (for example "assignments/file.pdf") are still accepted
     * during the migration window. Absolute paths, URLs, traversal segments,
     * and references to another institution are rejected.
     *
     * @return array{valid:bool,value:?string}
     */
    private function validateUploadReference($value, int $institutionId): array
    {
        if ($value === null) {
            return ['valid' => true, 'value' => null];
        }

        if (!is_string($value)) {
            return ['valid' => false, 'value' => null];
        }

        $normalized = str_replace('\\', '/', trim($value));
        if ($normalized === '') {
            return ['valid' => true, 'value' => null];
        }

        if (preg_match('#^[a-z][a-z0-9+.-]*://#i', $normalized) || str_starts_with($normalized, '//')) {
            return ['valid' => false, 'value' => null];
        }

        $normalized = ltrim($normalized, '/');
        if (str_starts_with($normalized, 'api/upload/')) {
            $normalized = substr($normalized, strlen('api/upload/'));
        } elseif (str_starts_with($normalized, 'uploads/')) {
            $normalized = substr($normalized, strlen('uploads/'));
        }

        if ($normalized === '' || str_contains($normalized, "\0")) {
            return ['valid' => false, 'value' => null];
        }

        $segments = explode('/', $normalized);
        foreach ($segments as $segment) {
            if ($segment === '' || $segment === '.' || $segment === '..') {
                return ['valid' => false, 'value' => null];
            }
        }

        if (ctype_digit($segments[0])) {
            if ($institutionId <= 0 || (int) $segments[0] !== $institutionId) {
                return ['valid' => false, 'value' => null];
            }
        }

        return ['valid' => true, 'value' => $normalized];
    }

    private function notifyActiveAssignment(array $assignment, array $actor): void
    {
        $courseId = (int) ($assignment['course_id'] ?? 0);
        $institutionId = (int) ($assignment['institution_id'] ?? 0);
        if ($courseId <= 0 || $institutionId <= 0) {
            return;
        }

        try {
            $title = trim((string) ($assignment['title'] ?? 'Assignment'));
            $students = $this->courseRepo->getEnrolledStudents($courseId);
            foreach ($students as $student) {
                $studentUserId = (int) ($student['user_id'] ?? 0);
                if ($studentUserId <= 0) {
                    continue;
                }
                $this->notificationRepo->create([
                    'sender_id' => (int) ($actor['user_id'] ?? 0) ?: null,
                    'institution_id' => $institutionId,
                    'user_id' => $studentUserId,
                    'target_role' => 'student',
                    'course_id' => $courseId,
                    'title' => 'New Assignment',
                    'message' => "Assignment '{$title}' is now active.",
                    'notification_type' => 'assignment_activated',
                    'link' => '/student/dashboard.html#assignments',
                ]);
            }
        } catch (\Throwable $error) {
            error_log('AssignmentController::notifyActiveAssignment ' . $error->getMessage());
        }
    }

    /**
     * Resolve parent_id from auth payload, with fallback lookup by user_id.
     */
    private function resolveParentId(array $user): int
    {
        $parentId = isset($user['parent_id']) ? (int) $user['parent_id'] : 0;
        if ($parentId > 0) {
            return $parentId;
        }

        $parent = $this->parentRepo->findByUserId((int) ($user['user_id'] ?? 0));
        return (int) ($parent['parent_id'] ?? 0);
    }

    /**
     * Resolve student_id from auth payload, with fallback lookup by user_id.
     */
    private function resolveStudentId(array $user): int
    {
        $studentId = isset($user['student_id']) ? (int) $user['student_id'] : 0;
        if ($studentId > 0) {
            return $studentId;
        }

        $student = $this->studentRepo->findByUserId((int) ($user['user_id'] ?? 0));
        return (int) ($student['student_id'] ?? 0);
    }

    /**
     * Escape text for a simple PDF content stream.
     */
    private function pdfEscape(string $text): string
    {
        $text = str_replace(["\\", "(", ")"], ["\\\\", "\\(", "\\)"], $text);
        return preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/', '', $text) ?? '';
    }

    /**
     * Create a minimal one-page PDF from plain text lines.
     */
    private function buildSimplePdf(array $lines): string
    {
        $ops = [];
        $y = 800;
        foreach ($lines as $line) {
            if ($y < 40) {
                break;
            }
            $ops[] = sprintf('BT /F1 11 Tf 50 %d Td (%s) Tj ET', $y, $this->pdfEscape((string) $line));
            $y -= 14;
        }

        $stream = implode("\n", $ops) . "\n";

        $pdf = "%PDF-1.4\n";
        $offsets = [];

        $offsets[] = strlen($pdf);
        $pdf .= "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n";

        $offsets[] = strlen($pdf);
        $pdf .= "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n";

        $offsets[] = strlen($pdf);
        $pdf .= "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n";

        $offsets[] = strlen($pdf);
        $pdf .= "4 0 obj << /Length " . strlen($stream) . " >> stream\n" . $stream . "endstream endobj\n";

        $offsets[] = strlen($pdf);
        $pdf .= "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n";

        $xrefOffset = strlen($pdf);
        $pdf .= "xref\n0 6\n";
        $pdf .= "0000000000 65535 f \n";
        foreach ($offsets as $off) {
            $pdf .= sprintf('%010d 00000 n ', $off) . "\n";
        }

        $pdf .= "trailer << /Size 6 /Root 1 0 R >>\nstartxref\n" . $xrefOffset . "\n%%EOF";
        return $pdf;
    }

    /**
     * Wrap a long string into shorter lines for PDF output.
     */
    private function wrapForPdf(string $text, int $width = 95): array
    {
        $normalized = trim(str_replace(["\r\n", "\r"], "\n", $text));
        if ($normalized === '') {
            return ['-'];
        }

        $wrapped = wordwrap($normalized, $width, "\n", true);
        return explode("\n", $wrapped);
    }

    /**
     * Get assignments for logged-in student with submission status.
     * GET /assignments/my
     */
    public function getMyAssignments(array $user): void
    {
        $roleMiddleware = new RoleMiddleware($user);
        if (!$roleMiddleware->requireRole(['student'])) {
            return;
        }

        $studentId = $this->resolveStudentId($user);

        if ($studentId <= 0) {
            Response::notFound('Student record not found');
            return;
        }

        $filters = [
            'status' => $_GET['status'] ?? '',
            'subject_id' => $_GET['subject_id'] ?? '',
            'search' => $_GET['search'] ?? '',
        ];

        $assignments = $this->repo->getAssignmentsForStudent($studentId, $filters);

        Response::success([
            'assignments' => $assignments,
            'count' => count($assignments),
        ]);
    }

    /**
     * Get assignments for a selected child linked to logged-in parent.
     * GET /parent/assignments?child_id={studentId}&status=pending|submitted|graded
     */
    public function getParentAssignments(array $user): void
    {
        $roleMiddleware = new RoleMiddleware($user);
        if (!$roleMiddleware->requireRole(['parent'])) {
            return;
        }

        $parentId = $this->resolveParentId($user);
        if ($parentId <= 0) {
            Response::notFound('Parent record not found');
            return;
        }

        $childId = isset($_GET['child_id']) ? (int) $_GET['child_id'] : 0;
        if ($childId <= 0) {
            Response::error('child_id is required', 400);
            return;
        }

        if (!$this->parentStudentRepo->relationshipExists($parentId, $childId)) {
            Response::forbidden('You do not have access to this child');
            return;
        }

        $filters = [
            'status' => $_GET['status'] ?? '',
            'subject_id' => $_GET['subject_id'] ?? '',
            'search' => $_GET['search'] ?? '',
        ];

        $assignments = $this->repo->getAssignmentsForStudent($childId, $filters);

        $summary = [
            'pending' => 0,
            'submitted' => 0,
            'graded' => 0,
            'total' => count($assignments),
            'completion_rate' => 0,
        ];

        foreach ($assignments as $assignment) {
            $status = strtolower((string) ($assignment['student_status'] ?? 'pending'));
            if (!isset($summary[$status])) {
                continue;
            }
            $summary[$status]++;
        }

        if ($summary['total'] > 0) {
            $completed = $summary['submitted'] + $summary['graded'];
            $summary['completion_rate'] = (int) round(($completed / $summary['total']) * 100);
        }

        Response::success([
            'child_id' => $childId,
            'assignments' => $assignments,
            'summary' => $summary,
            'count' => count($assignments),
        ]);
    }

    /**
     * Get all assignments for a course
     * GET /courses/{courseId}/assignments
     */
    public function getByCourse(array $user, int $courseId): void
    {
        // Check if course exists and user has access
        $course = $this->courseRepo->findById($courseId);

        if (!$course) {
            Response::error('Course not found', 404);
            return;
        }

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $course['institution_id'] !== AccessControl::institutionId($user)) {
            Response::error('Course not found', 404);
            return;
        }

        $roleMiddleware = new RoleMiddleware($user);
        if ($roleMiddleware->isAdmin()) {
            // Admins and super admins may view any course in their institution.
        } elseif ($roleMiddleware->isTeacher()) {
            if ((int) ($course['teacher_id'] ?? 0) !== (int) ($user['teacher_id'] ?? 0)) {
                Response::error('Course not found', 404);
                return;
            }
        } elseif ($roleMiddleware->isStudent()) {
            $studentId = $this->resolveStudentId($user);
            if ($studentId <= 0
                || !$this->courseRepo->isStudentEnrolledInCourse($courseId, $studentId)) {
                Response::error('Course not found', 404);
                return;
            }
        } else {
            Response::forbidden('You do not have access to this course');
            return;
        }

        $assignments = $this->repo->getCourseAssignments($courseId);

        Response::success([
            'assignments' => $assignments,
            'count' => count($assignments)
        ]);
    }

    /**
     * Get a single assignment
     * GET /assignments/{uuid}
     */
    public function show(array $user, string $uuid): void
    {
        $sanitizedUuid = UuidHelper::sanitize($uuid);
        if (!$sanitizedUuid) {
            Response::badRequest('Invalid UUID format');
            return;
        }

        $assignment = $this->repo->findByUuid($sanitizedUuid);

        if (!$assignment) {
            Response::error('Assignment not found', 404);
            return;
        }

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $assignment['institution_id'] !== AccessControl::institutionId($user)) {
            Response::error('Assignment not found', 404);
            return;
        }

        $roleMiddleware = new RoleMiddleware($user);
        if ($roleMiddleware->isAdmin()) {
            // Admins and super admins may view any assignment in their institution.
        } elseif ($roleMiddleware->isTeacher()) {
            if ((int) ($assignment['teacher_id'] ?? 0) !== (int) ($user['teacher_id'] ?? 0)) {
                Response::error('Assignment not found', 404);
                return;
            }
        } elseif ($roleMiddleware->isStudent()) {
            $studentId = $this->resolveStudentId($user);
            if ($studentId <= 0
                || !$this->courseRepo->isStudentEnrolledInCourse((int) $assignment['course_id'], $studentId)) {
                Response::error('Assignment not found', 404);
                return;
            }
        } else {
            Response::forbidden('You do not have access to this assignment');
            return;
        }

        Response::success($assignment);
    }

    /**
     * Create a new assignment (teacher/admin)
     * POST /assignments
     */
    public function create(array $user): void
    {
        $roleMiddleware = new RoleMiddleware($user);
        if (!$roleMiddleware->requireRole(['admin', 'teacher', 'super_admin'])) {
            return;
        }

        $data = json_decode(file_get_contents('php://input'), true);

        if (!is_array($data)) {
            Response::error('Invalid JSON payload', 400);
            return;
        }

        $validator = new Validator($data);
        $validator->required(['course_id', 'title'])
            ->numeric('course_id')
            ->numeric('section_id')
            ->max('title', 200)
            ->max('file_path', 500)
            ->numeric('max_score')
            ->numeric('passing_score')
            ->in('submission_type', ['text', 'file', 'both'])
            ->in('status', ['draft', 'active', 'archived']);

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        if (array_key_exists('due_date', $data)) {
            $data['due_date'] = $this->normalizeDateTime($data['due_date']);
        }
        if (array_key_exists('publish_date', $data)) {
            $data['publish_date'] = $this->normalizeDateTime($data['publish_date']);
        }

        // Check if course exists
        $course = $this->courseRepo->findById($data['course_id']);

        if (!$course) {
            Response::error('Course not found', 404);
            return;
        }

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $course['institution_id'] !== AccessControl::institutionId($user)) {
            Response::error('Course not found', 404);
            return;
        }

        // Teachers can only create assignments for their own courses
        if ($roleMiddleware->isTeacher() && !$roleMiddleware->isAdmin()
            && ($course['teacher_id'] ?? 0) != ($user['teacher_id'] ?? 0)) {
            Response::forbidden('You can only create assignments for your own courses');
            return;
        }

        if (array_key_exists('file_path', $data)) {
            $fileCheck = $this->validateUploadReference($data['file_path'], (int) $course['institution_id']);
            if (!$fileCheck['valid']) {
                Response::validationError(['file_path' => 'Invalid or cross-institution file reference']);
                return;
            }
            $data['file_path'] = $fileCheck['value'];
        }

        $assignmentId = $this->repo->create($data);

        if (($data['status'] ?? 'draft') === 'active') {
            $createdAssignment = $this->repo->findById($assignmentId);
            if ($createdAssignment) {
                $this->notifyActiveAssignment($createdAssignment, $user);
            }
        }

        // Send notification if assignment is active and almost due
        if (!empty($data['course_id']) && !empty($data['due_date']) && $data['status'] === 'active') {
            $this->notifyAlmostDueAssignment($data['course_id'], $assignmentId, $data);
        }

        Response::success([
            'message' => 'Assignment created successfully',
            'assignment_id' => $assignmentId
        ], 201);
    }

    /**
     * Update an assignment (teacher/admin)
     * PUT /assignments/{uuid}
     */
    public function update(array $user, string $uuid): void
    {
        $sanitizedUuid = UuidHelper::sanitize($uuid);
        if (!$sanitizedUuid) {
            Response::badRequest('Invalid UUID format');
            return;
        }

        $roleMiddleware = new RoleMiddleware($user);
        if (!$roleMiddleware->requireRole(['admin', 'teacher', 'super_admin'])) {
            return;
        }

        // Check if assignment exists
        $assignment = $this->repo->findByUuid($sanitizedUuid);

        if (!$assignment) {
            Response::error('Assignment not found', 404);
            return;
        }

        $assignmentId = $assignment['assignment_id'];

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $assignment['institution_id'] !== AccessControl::institutionId($user)) {
            Response::error('Assignment not found', 404);
            return;
        }

        // Teachers can only update their own assignments
        if ($roleMiddleware->isTeacher() && !$roleMiddleware->isAdmin()
            && ($assignment['teacher_id'] ?? 0) != ($user['teacher_id'] ?? 0)) {
            Response::forbidden('You can only update your own assignments');
            return;
        }

        $data = json_decode(file_get_contents('php://input'), true);

        if (!is_array($data)) {
            Response::error('Invalid JSON payload', 400);
            return;
        }

        $validator = new Validator($data);
        $validator->numeric('section_id')
            ->max('title', 200)
            ->max('file_path', 500)
            ->numeric('max_score')
            ->numeric('passing_score')
            ->in('submission_type', ['text', 'file', 'both'])
            ->in('status', ['draft', 'active', 'archived']);

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        if (array_key_exists('due_date', $data)) {
            $data['due_date'] = $this->normalizeDateTime($data['due_date']);
        }
        if (array_key_exists('publish_date', $data)) {
            $data['publish_date'] = $this->normalizeDateTime($data['publish_date']);
        }

        if (array_key_exists('file_path', $data)) {
            $fileCheck = $this->validateUploadReference($data['file_path'], (int) $assignment['institution_id']);
            if (!$fileCheck['valid']) {
                Response::validationError(['file_path' => 'Invalid or cross-institution file reference']);
                return;
            }
            $data['file_path'] = $fileCheck['value'];
        }

        $wasActive = strtolower((string) ($assignment['status'] ?? '')) === 'active';
        $this->repo->update($assignmentId, $data);

        if (!$wasActive && strtolower((string) ($data['status'] ?? '')) === 'active') {
            $updatedAssignment = $this->repo->findById($assignmentId);
            if ($updatedAssignment) {
                $this->notifyActiveAssignment($updatedAssignment, $user);
            }
        }

        // Send notification if assignment is active and almost due
        if (!empty($data['status']) && $data['status'] === 'active') {
            $updatedAssignment = $this->repo->findById($assignmentId);
            if ($updatedAssignment && !empty($updatedAssignment['due_date'])) {
                $this->notifyAlmostDueAssignment($updatedAssignment['course_id'], $assignmentId, $updatedAssignment);
            }
        }

        Response::success(['message' => 'Assignment updated successfully']);
    }

    /**
     * Delete an assignment (teacher/admin)
     * DELETE /assignments/{uuid}
     */
    public function delete(array $user, string $uuid): void
    {
        $sanitizedUuid = UuidHelper::sanitize($uuid);
        if (!$sanitizedUuid) {
            Response::badRequest('Invalid UUID format');
            return;
        }

        $roleMiddleware = new RoleMiddleware($user);
        if (!$roleMiddleware->requireRole(['admin', 'teacher', 'super_admin'])) {
            return;
        }

        // Check if assignment exists
        $assignment = $this->repo->findByUuid($sanitizedUuid);

        if (!$assignment) {
            Response::error('Assignment not found', 404);
            return;
        }

        $assignmentId = $assignment['assignment_id'];

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $assignment['institution_id'] !== AccessControl::institutionId($user)) {
            Response::error('Assignment not found', 404);
            return;
        }

        // Teachers can only delete their own assignments
        if ($roleMiddleware->isTeacher() && !$roleMiddleware->isAdmin()
            && ($assignment['teacher_id'] ?? 0) != ($user['teacher_id'] ?? 0)) {
            Response::forbidden('You can only delete your own assignments');
            return;
        }

        $this->repo->delete($assignmentId);

        Response::success(['message' => 'Assignment deleted successfully']);
    }

    /**
     * Get submissions for an assignment (teacher/admin)
     * GET /assignments/{uuid}/submissions
     */
    public function getSubmissions(array $user, string $uuid): void
    {
        $sanitizedUuid = UuidHelper::sanitize($uuid);
        if (!$sanitizedUuid) {
            Response::badRequest('Invalid UUID format');
            return;
        }

        $roleMiddleware = new RoleMiddleware($user);
        if (!$roleMiddleware->requireRole(['admin', 'teacher', 'super_admin'])) {
            return;
        }

        // Check if assignment exists
        $assignment = $this->repo->findByUuid($sanitizedUuid);

        if (!$assignment) {
            Response::error('Assignment not found', 404);
            return;
        }

        $assignmentId = $assignment['assignment_id'];

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $assignment['institution_id'] !== AccessControl::institutionId($user)) {
            Response::error('Assignment not found', 404);
            return;
        }

        // Teachers can only view submissions for their own assignments
        if ($roleMiddleware->isTeacher() && !$roleMiddleware->isAdmin()
            && ($assignment['teacher_id'] ?? 0) != ($user['teacher_id'] ?? 0)) {
            Response::forbidden('You can only view submissions for your own assignments');
            return;
        }

        $submissions = $this->repo->getSubmissions($assignmentId);

        Response::success([
            'submissions' => $submissions,
            'count' => count($submissions),
            'max_score' => $assignment['max_score'] ?? null,
            'due_date' => $assignment['due_date'] ?? null,
            'assignment' => [
                'uuid' => $sanitizedUuid,
                'title' => $assignment['title'] ?? '',
                'max_score' => $assignment['max_score'] ?? null,
                'due_date' => $assignment['due_date'] ?? null,
            ],
        ]);
    }

    /**
     * Return all submission data required for client-side export (teacher/admin).
     * GET /assignments/{uuid}/submissions/download-all
     */
    public function downloadAllSubmissions(array $user, string $uuid): void
    {
        $sanitizedUuid = UuidHelper::sanitize($uuid);
        if (!$sanitizedUuid) {
            Response::badRequest('Invalid UUID format');
            return;
        }

        $roleMiddleware = new RoleMiddleware($user);
        if (!$roleMiddleware->requireRole(['admin', 'teacher', 'super_admin'])) {
            return;
        }

        $assignment = $this->repo->findByUuid($sanitizedUuid);
        if (!$assignment) {
            Response::error('Assignment not found', 404);
            return;
        }

        if (!AccessControl::isSuperAdmin($user)
            && (int) $assignment['institution_id'] !== AccessControl::institutionId($user)) {
            Response::error('Assignment not found', 404);
            return;
        }

        if ($roleMiddleware->isTeacher() && !$roleMiddleware->isAdmin()
            && ($assignment['teacher_id'] ?? 0) != ($user['teacher_id'] ?? 0)) {
            Response::forbidden('You can only download submissions for your own assignments');
            return;
        }

        $submissions = $this->repo->getSubmissions((int) $assignment['assignment_id']);

        Response::success([
            'assignment' => [
                'uuid' => $sanitizedUuid,
                'title' => $assignment['title'] ?? '',
                'submission_type' => strtolower((string) ($assignment['submission_type'] ?? 'both')),
                'max_score' => $assignment['max_score'] ?? null,
                'institution_name' => $assignment['institution_name'] ?? '',
                'institution_code' => $assignment['institution_code'] ?? '',
                'logo_url' => $assignment['logo_url'] ?? '',
            ],
            'submissions' => $submissions,
            'count' => count($submissions),
        ]);
    }

    /**
     * Publish assignment grades (teacher/admin).
     * POST /assignments/{uuid}/submissions/publish
     */
    public function publishSubmissionGrades(array $user, string $uuid): void
    {
        $sanitizedUuid = UuidHelper::sanitize($uuid);
        if (!$sanitizedUuid) {
            Response::badRequest('Invalid UUID format');
            return;
        }

        $roleMiddleware = new RoleMiddleware($user);
        if (!$roleMiddleware->requireRole(['admin', 'teacher', 'super_admin'])) {
            return;
        }

        $assignment = $this->repo->findByUuid($sanitizedUuid);
        if (!$assignment) {
            Response::error('Assignment not found', 404);
            return;
        }

        if (!AccessControl::isSuperAdmin($user)
            && (int) $assignment['institution_id'] !== AccessControl::institutionId($user)) {
            Response::error('Assignment not found', 404);
            return;
        }

        if ($roleMiddleware->isTeacher() && !$roleMiddleware->isAdmin()
            && ($assignment['teacher_id'] ?? 0) != ($user['teacher_id'] ?? 0)) {
            Response::forbidden('You can only publish grades for your own assignments');
            return;
        }

        $updatedCount = $this->repo->publishGradesForAssignment((int) $assignment['assignment_id']);

        Response::success([
            'message' => 'Grades published successfully',
            'updated' => $updatedCount,
        ]);
    }

    /**
     * Submit an assignment (student)
     * POST /assignments/{uuid}/submit
     */
    public function submit(array $user, string $uuid): void
    {
        $sanitizedUuid = UuidHelper::sanitize($uuid);
        if (!$sanitizedUuid) {
            Response::badRequest('Invalid UUID format');
            return;
        }

        $roleMiddleware = new RoleMiddleware($user);
        if (!$roleMiddleware->requireRole(['student'])) {
            return;
        }

        // Check if assignment exists
        $assignment = $this->repo->findByUuid($sanitizedUuid);

        if (!$assignment) {
            Response::error('Assignment not found', 404);
            return;
        }

        $assignmentId = $assignment['assignment_id'];

        // Check authorization (student must be enrolled in the course)
        if (!AccessControl::isSuperAdmin($user)
            && (int) $assignment['institution_id'] !== AccessControl::institutionId($user)) {
            Response::error('Assignment not found', 404);
            return;
        }

        $studentId = $this->resolveStudentId($user);
        if ($studentId <= 0) {
            Response::notFound('Student record not found');
            return;
        }

        if (!$this->courseRepo->isStudentEnrolledInCourse((int) $assignment['course_id'], $studentId)) {
            Response::error('Assignment not found', 404);
            return;
        }

        // Check if assignment is past due date
        if ($assignment['due_date']) {
            $dueDate = new \DateTime($assignment['due_date']);
            $now = new \DateTime();
            if ($now > $dueDate) {
                Response::error('This assignment is past the due date and cannot be submitted.', 400);
                return;
            }
        }

        $data = json_decode(file_get_contents('php://input'), true);

        if (!is_array($data)) {
            Response::error('Invalid JSON payload', 400);
            return;
        }

        $validator = new Validator($data);
        $validator->max('submission_file', 500);

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        if (array_key_exists('submission_file', $data)) {
            $fileCheck = $this->validateUploadReference($data['submission_file'], (int) $assignment['institution_id']);
            if (!$fileCheck['valid']) {
                Response::validationError(['submission_file' => 'Invalid or cross-institution file reference']);
                return;
            }
            $data['submission_file'] = $fileCheck['value'];
        }

        $existingSubmission = $this->repo->getStudentSubmission($assignmentId, $studentId);
        if ($existingSubmission) {
            Response::error('You have already submitted this assignment. Resubmission is not allowed.', 409);
            return;
        }

        $data['assignment_id'] = $assignmentId;
        $data['student_id'] = $studentId;
        $data['course_id'] = $assignment['course_id'];

        $submissionId = $this->repo->submitAssignment($data);

        // Notify the course teacher about the new submission (in-app + email).
        try {
            $course = $this->courseRepo->findById((int) $assignment['course_id']);
            $teacherUserId = (int) ($course['teacher_user_id'] ?? 0);
            if ($teacherUserId > 0) {
                $studentName = trim((string) (($user['first_name'] ?? '') . ' ' . ($user['last_name'] ?? '')))
                    ?: (string) ($user['username'] ?? 'A student');
                $assignmentTitle = trim((string) ($assignment['title'] ?? 'Assignment'));
                $this->notificationRepo->create([
                    'institution_id' => (int) $assignment['institution_id'],
                    'sender_id' => (int) $user['user_id'],
                    'user_id' => $teacherUserId,
                    'target_role' => 'teacher',
                    'course_id' => (int) $assignment['course_id'],
                    'title' => 'Assignment Submitted',
                    'message' => "{$studentName} submitted '{$assignmentTitle}'.",
                    'notification_type' => 'assignment_submitted',
                    'link' => '/teacher/dashboard.html#assignments',
                ]);
            }
        } catch (\Throwable $e) {
            error_log('AssignmentController::submit notification error: ' . $e->getMessage());
        }

        Response::success([
            'message' => 'Assignment submitted successfully',
            'submission_id' => $submissionId
        ], 201);
    }

    /**
     * Grade a submission (teacher/admin)
     * PUT /assignment-submissions/{id}/grade
     */
    public function gradeSubmission(array $user, int $id): void
    {
        $roleMiddleware = new RoleMiddleware($user);
        if (!$roleMiddleware->requireRole(['admin', 'teacher', 'super_admin'])) {
            return;
        }

        // Check if submission exists
        $submission = $this->repo->findSubmissionById($id);

        if (!$submission) {
            Response::error('Submission not found', 404);
            return;
        }

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $submission['institution_id'] !== AccessControl::institutionId($user)) {
            Response::error('Submission not found', 404);
            return;
        }

        // Teachers can only grade submissions for their own courses
        if ($roleMiddleware->isTeacher() && !$roleMiddleware->isAdmin()
            && ($submission['teacher_id'] ?? 0) != ($user['teacher_id'] ?? 0)) {
            Response::forbidden('You can only grade submissions for your own courses');
            return;
        }

        $data = json_decode(file_get_contents('php://input'), true);

        if (!is_array($data)) {
            Response::error('Invalid JSON payload', 400);
            return;
        }

        $validator = new Validator($data);
        $validator->required(['score'])
            ->numeric('score');

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        $data['graded_by'] = $user['user_id'];

        if (!$this->repo->gradeSubmission($id, $data)) {
            Response::serverError('Failed to update score');
            return;
        }

        try {
            $student = $this->studentRepo->findById((int) ($submission['student_id'] ?? 0));
            $studentUserId = (int) ($student['user_id'] ?? 0);
            if ($studentUserId > 0) {
                $assignment = $this->repo->findById((int) ($submission['assignment_id'] ?? 0));
                $assignmentTitle = trim((string) ($assignment['title'] ?? 'Assignment'));
                $this->notificationRepo->create([
                    'sender_id' => (int) ($user['user_id'] ?? 0) ?: null,
                    'institution_id' => (int) ($submission['institution_id'] ?? 0),
                    'user_id' => $studentUserId,
                    'target_role' => 'student',
                    'course_id' => (int) ($submission['course_id'] ?? 0),
                    'title' => 'Assignment Graded',
                    'message' => "Your submission for '{$assignmentTitle}' has been graded.",
                    'notification_type' => 'assignment_graded',
                    'link' => '/student/dashboard.html#assignments',
                ]);
            }
        } catch (\Throwable $error) {
            error_log('AssignmentController::gradeSubmission notification error: ' . $error->getMessage());
        }

        Response::success([
            'message' => 'Submission graded successfully',
            'status' => $submission['status'] ?? null,
        ]);
    }

    /**
     * Send "almost due" notifications for an assignment.
     * Sends only when the assignment due date is within 3 days and the status is active.
     */
    private function notifyAlmostDueAssignment(int $courseId, int $assignmentId, array $assignmentData): void
    {
        try {
            $status = strtolower((string) ($assignmentData['status'] ?? ''));
            $dueDate = (string) ($assignmentData['due_date'] ?? '');
            if ($status !== 'active' || $dueDate === '') {
                return;
            }

            $dueDateObject = \DateTime::createFromFormat('Y-m-d H:i:s', $dueDate) ?: \DateTime::createFromFormat('Y-m-d', $dueDate);
            if (!$dueDateObject) {
                return;
            }

            $today = new \DateTime('today');
            $daysUntilDue = (int) $today->diff($dueDateObject)->format('%r%a');
            if ($daysUntilDue < 0 || $daysUntilDue > 3) {
                return;
            }

            $course = $this->courseRepo->findById($courseId);
            if (!$course) {
                return;
            }

            $enrolledStudents = $this->courseRepo->getEnrolledStudents($courseId);
            if (!$enrolledStudents) {
                return;
            }

            $title = 'Assignment Almost Due';
            $assignmentTitle = trim((string) ($assignmentData['title'] ?? 'Untitled Assignment'));
            $courseName = trim((string) (($course['class_name'] ?? '') . ' ' . ($course['subject_name'] ?? '')));
            if ($courseName === '') {
                $courseName = 'the class subject';
            }

            foreach ($enrolledStudents as $student) {
                $studentUserId = (int) ($student['user_id'] ?? 0);
                if ($studentUserId <= 0) {
                    continue;
                }

                $studentName = trim((string) (($student['first_name'] ?? '') . ' ' . ($student['last_name'] ?? '')));
                $message = ($studentName !== '' ? $studentName . ', ' : '') . "assignment '{$assignmentTitle}' is due on {$dueDateObject->format('Y-m-d')} for {$courseName} (ID: {$courseId}).";

                if ($this->notificationRepo->quizActivationExists($studentUserId, $courseId, $title, $message)) {
                    continue;
                }

                $this->notificationRepo->create([
                    'sender_id' => isset($assignmentData['teacher_id']) ? (int) $assignmentData['teacher_id'] : null,
                    'user_id' => $studentUserId,
                    'target_role' => 'student',
                    'course_id' => $courseId,
                    'title' => $title,
                    'message' => $message,
                    'notification_type' => 'assignment_almost_due',
                    'link' => '/student/dashboard.html#assignments',
                ]);
            }

            $teacherUserId = (int) ($course['teacher_user_id'] ?? 0);
            if ($teacherUserId > 0) {
                $teacherMessage = "Your assignment '{$assignmentTitle}' is due on {$dueDateObject->format('Y-m-d')} for {$courseName} (ID: {$courseId}).";
                if (!$this->notificationRepo->quizActivationExists($teacherUserId, $courseId, $title, $teacherMessage)) {
                    $this->notificationRepo->create([
                        'sender_id' => isset($assignmentData['teacher_id']) ? (int) $assignmentData['teacher_id'] : null,
                        'user_id' => $teacherUserId,
                        'target_role' => 'teacher',
                        'course_id' => $courseId,
                        'title' => $title,
                        'message' => $teacherMessage,
                        'notification_type' => 'assignment_almost_due',
                        'link' => '/teacher/dashboard.html#assignments',
                    ]);
                }
            }
        } catch (\Throwable $e) {
            error_log('AssignmentController::notifyAlmostDueAssignment error: ' . $e->getMessage());
        }
    }
}