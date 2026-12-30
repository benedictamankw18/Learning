<?php

// fixerMarker: 2026-11-30 pdf-signed-preview

namespace App\Controllers;

use App\Utils\Response;
use App\Utils\Validator;
use App\Repositories\ClassSubjectRepository;
use App\Repositories\ClassRepository;
use App\Repositories\SubjectRepository;
use App\Repositories\TeacherRepository;
use App\Repositories\NotificationRepository;
use App\Repositories\InstitutionRepository;
use App\Middleware\RoleMiddleware;
use App\Security\AccessControl;
use App\Services\MaterialPreviewService;

class ClassSubjectController
{
    private ClassSubjectRepository $repo;
    private ClassRepository $classRepo;
    private SubjectRepository $subjectRepo;
    private TeacherRepository $teacherRepo;
    private NotificationRepository $notificationRepo;
    private InstitutionRepository $institutionRepo;
    private MaterialPreviewService $materialPreview;

    public function __construct()
    {
        $this->repo = new ClassSubjectRepository();
        $this->classRepo = new ClassRepository();
        $this->subjectRepo = new SubjectRepository();
        $this->teacherRepo = new TeacherRepository();
        $this->notificationRepo = new NotificationRepository();
        $this->institutionRepo = new InstitutionRepository();
        $this->materialPreview = new MaterialPreviewService();
    }

    private function notifyMaterialChanged(array $classSubject, string $action, array $actor): void
    {
        try {
            $courseId = (int) ($classSubject['course_id'] ?? $classSubject['id'] ?? 0);
            $institutionId = (int) ($classSubject['institution_id'] ?? 0);
            if ($courseId <= 0 || $institutionId <= 0) {
                return;
            }

            $name = trim((string) (($classSubject['class_name'] ?? '') . ' ' . ($classSubject['subject_name'] ?? '')));
            if ($name === '') {
                $name = 'class subject';
            }

            $title = 'Course Material ' . ($action === 'created' ? 'Created' : 'Updated');
            $message = 'Course material was ' . $action . ' for ' . $name . ' (ID: ' . $courseId . ').';
            $senderId = (int) ($actor['user_id'] ?? 0);

            $students = $this->repo->getEnrolledStudents($courseId);
            foreach ($students as $student) {
                $studentUserId = (int) ($student['user_id'] ?? 0);
                if ($studentUserId <= 0) {
                    continue;
                }

                $this->notificationRepo->create([
                    'sender_id' => $senderId > 0 ? $senderId : null,
                    'institution_id' => $institutionId,
                    'user_id' => $studentUserId,
                    'target_role' => 'student',
                    'course_id' => $courseId,
                    'title' => $title,
                    'message' => $message,
                    'notification_type' => 'course_material_' . $action,
                    'link' => '/student/dashboard.html#course-materials',
                ]);
            }

            $teacherId = (int) ($classSubject['teacher_id'] ?? 0);
            if ($teacherId > 0) {
                $teacher = $this->teacherRepo->findById($teacherId);
                $teacherUserId = (int) ($teacher['user_id'] ?? 0);
                if ($teacherUserId > 0) {
                    $this->notificationRepo->create([
                        'sender_id' => $senderId > 0 ? $senderId : null,
                        'institution_id' => $institutionId,
                        'user_id' => $teacherUserId,
                        'target_role' => 'teacher',
                        'course_id' => $courseId,
                        'title' => $title,
                        'message' => $message,
                        'notification_type' => 'course_material_' . $action,
                        'link' => '/teacher/dashboard.html#course-materials',
                    ]);
                }
            }
        } catch (\Throwable $e) {
            error_log('ClassSubjectController::notifyMaterialChanged ' . $e->getMessage());
        }
    }

    private function notifyScheduleChanged(int $institutionId, int $courseId, string $action): void
    {
        try {
            if ($institutionId <= 0 || $courseId <= 0) {
                return;
            }

            if (!$this->institutionRepo->getTimetablePublished($institutionId)) {
                return;
            }

            foreach (['admin', 'teacher', 'student', 'parent'] as $role) {
                $this->notificationRepo->create([
                    'sender_id' => null,
                    'institution_id' => $institutionId,
                    'target_role' => $role,
                    'course_id' => $courseId,
                    'title' => 'Course Schedule ' . ($action === 'created' ? 'Created' : 'Updated'),
                    'message' => 'A course schedule was ' . $action . ' for class subject (ID: ' . $courseId . ').',
                    'notification_type' => 'course_schedule_' . $action,
                    'link' => '/' . $role . '/dashboard.html#timetable',
                ]);
            }
        } catch (\Throwable $e) {
            error_log('ClassSubjectController::notifyScheduleChanged ' . $e->getMessage());
        }
    }

    private function notifyClassSubjectAssigned(int $courseId, array $actor): void
    {
        try {
            $classSubject = $this->repo->findById($courseId);
            if (!$classSubject) {
                return;
            }

            $institutionId = (int) ($classSubject['institution_id'] ?? 0);
            $className = trim((string) ($classSubject['class_name'] ?? 'class'));
            $subjectName = trim((string) ($classSubject['subject_name'] ?? 'subject'));
            $senderId = (int) ($actor['user_id'] ?? 0) ?: null;
            $message = "{$subjectName} has been assigned to {$className}.";
            $teacherId = (int) ($classSubject['teacher_id'] ?? 0);
            if ($teacherId > 0) {
                $teacher = $this->teacherRepo->findById($teacherId);
                $teacherUserId = (int) ($teacher['user_id'] ?? 0);
                if ($teacherUserId > 0) {
                    $this->notificationRepo->create([
                        'sender_id' => $senderId,
                        'institution_id' => $institutionId,
                        'user_id' => $teacherUserId,
                        'target_role' => 'teacher',
                        'course_id' => $courseId,
                        'title' => 'Class Subject Assigned',
                        'message' => "You have been assigned to teach {$subjectName} to {$className}.",
                        'notification_type' => 'class_subject_assigned',
                        'link' => '/teacher/dashboard.html#my-subjects',
                    ]);
                }
            }

            foreach ($this->repo->getEnrolledStudents($courseId) as $student) {
                $studentUserId = (int) ($student['user_id'] ?? 0);
                if ($studentUserId <= 0) {
                    continue;
                }
                $this->notificationRepo->create([
                    'sender_id' => $senderId,
                    'institution_id' => $institutionId,
                    'user_id' => $studentUserId,
                    'target_role' => 'student',
                    'course_id' => $courseId,
                    'title' => 'Class Subject Assigned',
                    'message' => $message,
                    'notification_type' => 'class_subject_assigned',
                    'link' => '/student/dashboard.html#classes',
                ]);
            }
        } catch (\Throwable $error) {
            error_log('ClassSubjectController::notifyClassSubjectAssigned ' . $error->getMessage());
        }
    }

    /**
     * Get all class subjects (with pagination)
     * In Ghana SHS: A class subject is a subject taught to a specific class
     */
    public function index(array $user): void
    {
        $page = isset($_GET['page']) ? (int) $_GET['page'] : 1;
        $limit = isset($_GET['limit']) ? (int) $_GET['limit'] : 20;
        $institutionId = isset($_GET['institution_id']) ? (int) $_GET['institution_id'] : null;
        $classId = isset($_GET['class_id']) ? (int) $_GET['class_id'] : null;
        $subjectId = isset($_GET['subject_id']) ? (int) $_GET['subject_id'] : null;
        $teacherId = isset($_GET['teacher_id']) ? (int) $_GET['teacher_id'] : null;

        // Only super admins may choose an institution.
        if (AccessControl::isSuperAdmin($user) && isset($_GET['institution_id'])) {
            $institutionId = (int) $_GET['institution_id'];
        } else {
            $institutionId = AccessControl::institutionId($user);
        }

        $classSubjects = $this->repo->getAll($page, $limit, $institutionId, $classId, $subjectId, $teacherId);
        $total = $this->repo->count($institutionId, $classId, $subjectId, $teacherId);

        Response::success([
            'data' => $classSubjects,
            'pagination' => [
                'current_page' => $page,
                'per_page' => $limit,
                'total' => $total,
                'total_pages' => ceil($total / $limit)
            ]
        ]);
    }

    /**
     * Get a single class subject by ID
     */
    public function show(array $user, int $id): void
    {
        $classSubject = $this->repo->findById($id);

        if (!$classSubject) {
            Response::notFound('Class subject not found');
            return;
        }

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $classSubject['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Class subject not found');
            return;
        }

        Response::success($classSubject);
    }

    /**
     * Create a new class subject (assign a subject to a class with a teacher)
     */
    public function create(array $user): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        if (!$roleMiddleware->requireRole(['admin', 'super_admin'])) {
            return;
        }

        $data = json_decode(file_get_contents('php://input'), true);

        if (!is_array($data)) {
            Response::error('Invalid JSON payload', 400);
            return;
        }

        // Set institution_id based on user role
        if (!AccessControl::isSuperAdmin($user)) {
            $institutionId = AccessControl::institutionId($user);
            if ($institutionId <= 0) {
                Response::error('Missing institution context', 400);
                return;
            }
            $data['institution_id'] = $institutionId;
        }

        $validator = new Validator($data);
        $validator->required(['institution_id', 'class_id', 'subject_id'])
            ->numeric('institution_id')
            ->numeric('class_id')
            ->numeric('subject_id');

        if (isset($data['teacher_id'])) {
            $validator->numeric('teacher_id');
        }

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        $class = $this->classRepo->findById((int) $data['class_id']);
        $subject = $this->subjectRepo->findById((int) $data['subject_id']);

        if (!$class || !$subject) {
            Response::validationError(['class_id' => 'Selected class or subject does not exist']);
            return;
        }

        if (!AccessControl::isSuperAdmin($user)
            && ((int) $class['institution_id'] !== AccessControl::institutionId($user)
                || (int) ($subject['institution_id'] ?? 0) !== AccessControl::institutionId($user))) {
            Response::forbidden('Class and subject must belong to your institution');
            return;
        }

        if (!empty($data['teacher_id'])) {
            $teacher = $this->teacherRepo->findById((int) $data['teacher_id']);
            if (!$teacher) {
                Response::validationError(['teacher_id' => 'Selected teacher does not exist']);
                return;
            }
            if (!AccessControl::isSuperAdmin($user)
                && (int) $teacher['institution_id'] !== AccessControl::institutionId($user)) {
                Response::forbidden('Teacher must belong to your institution');
                return;
            }
        }

        // Check if class subject already exists
        $exists = $this->repo->exists(
            $data['institution_id'],
            $data['class_id'],
            $data['subject_id'],
            $data['academic_year_id'] ?? null,
            $data['semester_id'] ?? null
        );

        if ($exists) {
            Response::badRequest('This subject is already assigned to this class for the specified academic year and semester');
            return;
        }

        $classSubjectId = $this->repo->create($data);

        if ($classSubjectId) {
            $this->notifyClassSubjectAssigned($classSubjectId, $user);
            Response::success([
                'message' => 'Class subject created successfully',
                'class_subject_id' => $classSubjectId
            ], 201);
        } else {
            Response::serverError('Failed to create class subject');
        }
    }

    /**
     * Update an existing class subject
     */
    public function update(array $user, int $id): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        if (!$roleMiddleware->requireRole(['admin', 'teacher', 'super_admin'])) {
            return;
        }

        $classSubject = $this->repo->findById($id);

        if (!$classSubject) {
            Response::notFound('Class subject not found');
            return;
        }

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $classSubject['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Class subject not found');
            return;
        }

        // Teachers can only update their own class subjects
        if ($roleMiddleware->isTeacher() && !$roleMiddleware->isAdmin()
            && $classSubject['teacher_id'] != ($user['teacher_id'] ?? 0)) {
            Response::forbidden('You can only update your own class subjects');
            return;
        }

        $data = json_decode(file_get_contents('php://input'), true);

        if (!is_array($data)) {
            Response::error('Invalid JSON payload', 400);
            return;
        }

        $validator = new Validator($data);

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        if (isset($data['class_id'])) {
            $class = $this->classRepo->findById((int) $data['class_id']);
            if (!$class || (!AccessControl::isSuperAdmin($user)
                && (int) $class['institution_id'] !== AccessControl::institutionId($user))) {
                Response::validationError(['class_id' => 'Selected class does not exist or belongs to another institution']);
                return;
            }
        }

        if (isset($data['subject_id'])) {
            $subject = $this->subjectRepo->findById((int) $data['subject_id']);
            if (!$subject || (!AccessControl::isSuperAdmin($user)
                && (int) ($subject['institution_id'] ?? 0) !== AccessControl::institutionId($user))) {
                Response::validationError(['subject_id' => 'Selected subject does not exist or belongs to another institution']);
                return;
            }
        }

        if (isset($data['teacher_id'])) {
            $teacher = $this->teacherRepo->findById((int) $data['teacher_id']);
            if (!$teacher || (!AccessControl::isSuperAdmin($user)
                && (int) $teacher['institution_id'] !== AccessControl::institutionId($user))) {
                Response::validationError(['teacher_id' => 'Selected teacher does not exist or belongs to another institution']);
                return;
            }
        }

        if (!AccessControl::isSuperAdmin($user)) {
            unset($data['institution_id']);
        }

        $success = $this->repo->update($id, $data);

        if ($success) {
            $previousTeacherId = (int) ($classSubject['teacher_id'] ?? 0);
            $newTeacherId = array_key_exists('teacher_id', $data)
                ? (int) $data['teacher_id']
                : $previousTeacherId;
            if ($newTeacherId > 0 && $newTeacherId !== $previousTeacherId) {
                $this->notifyClassSubjectAssigned($id, $user);
            }
            Response::success(['message' => 'Class subject updated successfully']);
        } else {
            Response::serverError('Failed to update class subject');
        }
    }

    /**
     * Delete a class subject
     */
    public function delete(array $user, int $id): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        if (!$roleMiddleware->requireRole(['admin', 'super_admin'])) {
            return;
        }

        $classSubject = $this->repo->findById($id);

        if (!$classSubject) {
            Response::notFound('Class subject not found');
            return;
        }

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $classSubject['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Class subject not found');
            return;
        }

        $success = $this->repo->delete($id);

        if ($success) {
            Response::success(['message' => 'Class subject deleted successfully']);
        } else {
            Response::serverError('Failed to delete class subject');
        }
    }

    /**
     * Get enrolled students for a class subject
     */
    public function getEnrolledStudents(array $user, int $id): void
    {
        $classSubject = $this->repo->findById($id);

        if (!$classSubject) {
            Response::notFound('Class subject not found');
            return;
        }

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $classSubject['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Class subject not found');
            return;
        }

        $students = $this->repo->getEnrolledStudents($id);

        Response::success(['data' => $students]);
    }

    /**
     * Get materials for a class subject
     */
    public function getMaterials(array $user, int $id): void
    {
        $classSubject = $this->repo->findById($id);

        if (!$classSubject) {
            Response::notFound('Class subject not found');
            return;
        }

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $classSubject['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Class subject not found');
            return;
        }

        $materials = $this->repo->getMaterials($id);

        if (AccessControl::hasRole($user, 'student')) {
            $studentId = isset($user['student_id']) ? (int) $user['student_id'] : 0;
            if ($studentId <= 0) {
                $studentId = $this->repo->getStudentIdByUserId((int) ($user['user_id'] ?? 0)) ?? 0;
            }

            if ($studentId > 0) {
                $completionMap = $this->repo->getMaterialCompletionMapForStudentCourse($id, $studentId);

                foreach ($materials as &$material) {
                    $materialId = (int) ($material['material_id'] ?? 0);
                    $completion = $completionMap[$materialId] ?? null;

                    $material['is_completed'] = $completion['is_completed'] ?? false;
                    $material['completed_at'] = $completion['completed_at'] ?? null;
                    $material['completion_source'] = $completion['completion_source'] ?? null;
                    $material['last_opened_at'] = $completion['last_opened_at'] ?? null;
                }
                unset($material);
            }
        }

        $isStudent = AccessControl::hasRole($user, 'student');
        $userId = (int) ($user['user_id'] ?? 0);
        $institutionId = (int) ($classSubject['institution_id'] ?? AccessControl::institutionId($user));

        foreach ($materials as &$material) {
            // Never expose the private cache path. Only a short-lived signed
            // URL may reach the browser.
            $previewPath = (string) ($material['preview_pdf_path'] ?? '');
            unset(
                $material['preview_pdf_path'],
                $material['preview_generated_at'],
                $material['preview_source_path'],
                $material['preview_attempted_at']
            );

            if ($previewPath === '' || !$this->materialPreview->isCacheUsable($previewPath, $previewPath)) {
                continue;
            }

            if ($isStudent) {
                $isActive = (int) ($material['is_active'] ?? 1) === 1
                    && strtolower((string) ($material['status'] ?? 'active')) !== 'inactive';
                if (!$isActive) {
                    continue;
                }
            }

            try {
                $signed = $this->materialPreview->signedPreviewUrl(
                    (int) ($material['material_id'] ?? 0),
                    (int) $id,
                    $userId,
                    $institutionId,
                    $previewPath
                );
                $material['preview_pdf_url'] = $signed['preview_pdf_url'];
            } catch (\Throwable $exception) {
                error_log('Unable to sign material preview URL: ' . $exception->getMessage());
            }
        }
        unset($material);

        Response::success(['data' => $materials]);
    }

    /**
     * Create a material for a class subject
     */
    public function createMaterial(array $user, int $id): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        if (!$roleMiddleware->requireRole(['admin', 'teacher', 'super_admin'])) {
            return;
        }

        $classSubject = $this->repo->findById($id);

        if (!$classSubject) {
            Response::notFound('Class subject not found');
            return;
        }

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $classSubject['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Class subject not found');
            return;
        }

        // Teachers can only add materials to their own class subjects
        if ($roleMiddleware->isTeacher() && !$roleMiddleware->isAdmin()
            && $classSubject['teacher_id'] != ($user['teacher_id'] ?? 0)) {
            Response::forbidden('You can only add materials to your own class subjects');
            return;
        }

        $data = json_decode(file_get_contents('php://input'), true);

        if (!is_array($data)) {
            Response::error('Invalid JSON payload', 400);
            return;
        }

        $data['course_id'] = $id;
        $data['uploaded_by'] = $user['user_id'];

        $validator = new Validator($data);
        $validator->required(['title', 'section_id'])
            ->maxLength('title', 200)
            ->numeric('section_id')
            ->numeric('order_index')
            ->numeric('is_required')
            ->numeric('is_active');

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        if (isset($data['access_permission'])) {
            $permission = strtolower((string) $data['access_permission']);
            if (!in_array($permission, ['view', 'download'], true)) {
                Response::validationError(['access_permission' => 'access_permission must be view or download']);
                return;
            }
            $data['access_permission'] = $permission;
        }

        if (isset($data['download_count'])) {
            $downloadCount = (int) $data['download_count'];
            if ($downloadCount < 0) {
                Response::validationError(['download_count' => 'download_count must be zero or greater']);
                return;
            }
            $data['download_count'] = $downloadCount;
        }

        if (array_key_exists('order_index', $data)) {
            $orderIndex = (int) $data['order_index'];
            if ($orderIndex < 0) {
                Response::validationError(['order_index' => 'order_index must be zero or greater']);
                return;
            }
            $data['order_index'] = $orderIndex;
        }

        if (array_key_exists('is_required', $data)) {
            $data['is_required'] = (int) ((int) $data['is_required'] ? 1 : 0);
        }

        if (array_key_exists('is_active', $data)) {
            $data['is_active'] = (int) ((int) $data['is_active'] ? 1 : 0);
            if (!array_key_exists('status', $data)) {
                $data['status'] = $data['is_active'] === 1 ? 'active' : 'inactive';
            }
        }

        $materialId = $this->repo->createMaterial($data);

        if ($materialId) {
            $this->notifyMaterialChanged($classSubject, 'created', $user);
            Response::success([
                'message' => 'Material created successfully',
                'material_id' => $materialId
            ], 201);
        } else {
            Response::serverError('Failed to create material. Ensure the section exists.');
        }
    }

    /**
     * Update a material for a class subject
     */
    public function updateMaterial(array $user, int $courseId, int $materialId): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        if (!$roleMiddleware->requireRole(['admin', 'teacher', 'super_admin'])) {
            return;
        }

        // Check if the material exists
        $material = $this->repo->findMaterialById($materialId);

        if (!$material) {
            Response::notFound('Material not found');
            return;
        }

        // Check if material belongs to the course
        if ($material['course_id'] != $courseId) {
            Response::badRequest('Material does not belong to this class subject');
            return;
        }

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $material['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Material not found');
            return;
        }

        // Teachers can only update materials for their own class subjects
        $classSubject = $this->repo->findById($courseId);
        if ($roleMiddleware->isTeacher() && !$roleMiddleware->isAdmin()
            && ($classSubject['teacher_id'] ?? 0) != ($user['teacher_id'] ?? 0)) {
            Response::forbidden('You can only update materials for your own class subjects');
            return;
        }

        $data = json_decode(file_get_contents('php://input'), true);

        if (!is_array($data)) {
            Response::error('Invalid JSON payload', 400);
            return;
        }

        $validator = new Validator($data);

        // Validate if fields are present
        if (isset($data['title'])) {
            $validator->maxLength('title', 200);
        }

        if (isset($data['section_id'])) {
            $validator->numeric('section_id');
        }

        if (isset($data['order_index'])) {
            $validator->numeric('order_index');
        }

        if (isset($data['is_required'])) {
            $validator->numeric('is_required');
        }

        if (isset($data['is_active'])) {
            $validator->numeric('is_active');
        }

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        if (isset($data['access_permission'])) {
            $permission = strtolower((string) $data['access_permission']);
            if (!in_array($permission, ['view', 'download'], true)) {
                Response::validationError(['access_permission' => 'access_permission must be view or download']);
                return;
            }
            $data['access_permission'] = $permission;
        }

        if (isset($data['download_count'])) {
            $downloadCount = (int) $data['download_count'];
            if ($downloadCount < 0) {
                Response::validationError(['download_count' => 'download_count must be zero or greater']);
                return;
            }
            $data['download_count'] = $downloadCount;
        }

        if (array_key_exists('order_index', $data)) {
            $orderIndex = (int) $data['order_index'];
            if ($orderIndex < 0) {
                Response::validationError(['order_index' => 'order_index must be zero or greater']);
                return;
            }
            $data['order_index'] = $orderIndex;
        }

        if (array_key_exists('is_required', $data)) {
            $data['is_required'] = (int) ((int) $data['is_required'] ? 1 : 0);
        }

        if (array_key_exists('is_active', $data)) {
            $data['is_active'] = (int) ((int) $data['is_active'] ? 1 : 0);
            if (!array_key_exists('status', $data)) {
                $data['status'] = $data['is_active'] === 1 ? 'active' : 'inactive';
            }
        }

        $success = $this->repo->updateMaterial($materialId, $data);

        if ($success) {
            $fileChanged = array_key_exists('file_path', $data)
                && (string) $data['file_path'] !== (string) ($material['file_path'] ?? '');
            if ($fileChanged) {
                $this->materialPreview->invalidate($material);
                $this->repo->clearMaterialPreview($materialId);
            }

            $this->notifyMaterialChanged($classSubject, 'updated', $user);
            Response::success(['message' => 'Material updated successfully']);
        } else {
            Response::serverError('Failed to update material');
        }
    }

    /**
     * Delete a material for a class subject
     */
    public function deleteMaterial(array $user, int $courseId, int $materialId): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        if (!$roleMiddleware->requireRole(['admin', 'teacher', 'super_admin'])) {
            return;
        }

        // Check if the material exists
        $material = $this->repo->findMaterialById($materialId);

        if (!$material) {
            Response::notFound('Material not found');
            return;
        }

        // Check if material belongs to the course
        if ($material['course_id'] != $courseId) {
            Response::badRequest('Material does not belong to this class subject');
            return;
        }

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $material['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Material not found');
            return;
        }

        // Teachers can only delete materials for their own class subjects
        $classSubject = $this->repo->findById($courseId);
        if ($roleMiddleware->isTeacher() && !$roleMiddleware->isAdmin()
            && ($classSubject['teacher_id'] ?? 0) != ($user['teacher_id'] ?? 0)) {
            Response::forbidden('You can only delete materials for your own class subjects');
            return;
        }

        // Remove the private cached PDF before the database row is gone.
        $this->materialPreview->invalidate($material);
        $this->repo->clearMaterialPreview($materialId);

        $success = $this->repo->deleteMaterial($materialId);

        if ($success) {
            Response::success(['message' => 'Material deleted successfully']);
        } else {
            Response::serverError('Failed to delete material');
        }
    }

    /**
     * Prepare (and cache, if needed) a server-side PDF preview for a PDF or an
     * Office document. Teachers, admins, and enrolled students may use it.
     */
    public function prepareMaterialPreview(array $user, int $courseId, int $materialId): void
    {
        $roleMiddleware = new RoleMiddleware($user);
        $isStudent = $roleMiddleware->isStudent();
        $isTeacher = $roleMiddleware->isTeacher();
        $isStaff = $roleMiddleware->isAdmin() || AccessControl::isSuperAdmin($user);

        if (!$isStudent && !$isTeacher && !$isStaff) {
            Response::forbidden('You cannot preview this material');
            return;
        }

        $material = $this->repo->findMaterialById($materialId);
        if (!$material) {
            Response::notFound('Material not found');
            return;
        }

        if ((int) $material['course_id'] !== $courseId) {
            Response::badRequest('Material does not belong to this class subject');
            return;
        }

        if (!AccessControl::isSuperAdmin($user)
            && (int) $material['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Material not found');
            return;
        }

        $materialIsActive = (int) ($material['is_active'] ?? 1) === 1
            && strtolower((string) ($material['status'] ?? 'active')) !== 'inactive';

        if ($isStudent && !$materialIsActive) {
            Response::notFound('Material not found');
            return;
        }

        if ($isStudent) {
            $studentId = isset($user['student_id']) ? (int) $user['student_id'] : 0;
            if ($studentId <= 0) {
                $studentId = $this->repo->getStudentIdByUserId((int) ($user['user_id'] ?? 0)) ?? 0;
            }

            if ($studentId <= 0 || !$this->repo->isStudentEnrolledInCourse($courseId, $studentId)) {
                Response::forbidden('You are not actively enrolled in this class subject');
                return;
            }
        }

        if ($isTeacher && !$isStaff) {
            $classSubject = $this->repo->findById($courseId);
            if (!$classSubject || (int) ($classSubject['teacher_id'] ?? 0) !== (int) ($user['teacher_id'] ?? 0)) {
                Response::forbidden('You can only preview materials in your own class subjects');
                return;
            }
        }

        if (!$this->materialPreview->isPreviewableMaterial($material)) {
            Response::error('Preview is only available for PDF and Office documents.', 422);
            return;
        }

        $institutionId = (int) $material['institution_id'];
        $sourcePath = $this->materialPreview->resolveSourcePath((string) ($material['file_path'] ?? ''), $institutionId);
        if ($sourcePath === null) {
            Response::error('The source file is unavailable for preview.', 422);
            return;
        }

        $fingerprint = $this->materialPreview->sourceFingerprint($sourcePath);
        if ($fingerprint === null) {
            $this->repo->markMaterialPreviewAttempted($materialId);
            Response::error('This file is too large to preview.', 422);
            return;
        }

        $expectedPath = $this->materialPreview->cacheRelativePath($institutionId, $materialId, $fingerprint);
        $cachedPath = (string) ($material['preview_pdf_path'] ?? '');

        if ($cachedPath !== '' && $cachedPath !== $expectedPath) {
            $this->materialPreview->invalidate($material);
            $this->repo->clearMaterialPreview($materialId);
            $cachedPath = '';
            $material['preview_attempted_at'] = null;
        }

        if ($this->materialPreview->isCacheUsable($cachedPath, $expectedPath)) {
            try {
                $signed = $this->materialPreview->signedPreviewUrl(
                    $materialId,
                    $courseId,
                    (int) ($user['user_id'] ?? 0),
                    $institutionId,
                    $expectedPath
                );
                Response::success($signed, 'Preview is ready.');
            } catch (\Throwable $exception) {
                error_log('Unable to sign material preview URL: ' . $exception->getMessage());
                Response::serverError('Preview is temporarily unavailable');
            }
            return;
        }

        if ($this->materialPreview->isRecentAttempt($material['preview_attempted_at'] ?? null)) {
            Response::error('Preview is not available for this file yet. Please try again later.', 409);
            return;
        }

        $this->repo->markMaterialPreviewAttempted($materialId);

        try {
            $prepared = $this->materialPreview->isPdfMaterial($material)
                ? $this->materialPreview->ensureCachedPdf($sourcePath, $expectedPath)
                : $this->materialPreview->ensureConverted($sourcePath, $expectedPath);
        } catch (\Throwable $exception) {
            error_log('Material preview preparation failed: ' . $exception->getMessage());
            $prepared = false;
        }

        if (!$prepared) {
            Response::error('Preview could not be generated for this file.', 422);
            return;
        }

        if (!$this->repo->saveMaterialPreview($materialId, $expectedPath, (string) ($material['file_path'] ?? ''))) {
            Response::serverError('Failed to save preview metadata');
            return;
        }

        try {
            $signed = $this->materialPreview->signedPreviewUrl(
                $materialId,
                $courseId,
                (int) ($user['user_id'] ?? 0),
                $institutionId,
                $expectedPath
            );
        } catch (\Throwable $exception) {
            error_log('Unable to sign material preview URL: ' . $exception->getMessage());
            Response::serverError('Preview is temporarily unavailable');
            return;
        }

        Response::success($signed, 'Preview generated successfully.');
    }

    /**
     * Stream a cached preview PDF using only a short-lived signed token.
     * Iframes cannot send the Authorization header, so this route is public
     * but verifies the HMAC token and its binding to the current material row.
     */
    public function streamMaterialPreview(int $materialId): void
    {
        $token = (string) ($_GET['token'] ?? '');
        $claims = $this->materialPreview->verifyToken($token);
        if ($claims === null) {
            Response::notFound('Preview link is invalid or expired');
            return;
        }

        $material = $this->repo->findMaterialById($materialId);
        if (!$material) {
            Response::notFound('Preview not found');
            return;
        }

        $relativePath = (string) ($material['preview_pdf_path'] ?? '');
        if ($relativePath === '') {
            Response::notFound('Preview not found');
            return;
        }

        if (!$this->materialPreview->tokenMatches(
            $claims,
            $materialId,
            (int) ($material['course_id'] ?? 0),
            (int) ($material['institution_id'] ?? 0),
            $relativePath
        )) {
            Response::notFound('Preview link is invalid or expired');
            return;
        }

        if (!$this->materialPreview->isCacheUsable($relativePath, $relativePath)) {
            Response::notFound('Preview file is no longer available');
            return;
        }

        $absolutePath = $this->materialPreview->resolveCachePath($relativePath);
        if ($absolutePath === null) {
            Response::notFound('Preview file is no longer available');
            return;
        }

        header('Content-Type: application/pdf');
        header('Content-Length: ' . (string) filesize($absolutePath));
        header('Cache-Control: private, no-store, max-age=0');
        header('X-Content-Type-Options: nosniff');
        header('Content-Disposition: inline; filename="preview.pdf"');
        readfile($absolutePath);
        exit;
    }

    /**
     * Mark a material as completed by a student.
     */
    public function completeMaterial(array $user, int $courseId, int $materialId): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        if (!$roleMiddleware->requireRole(['student'])) {
            return;
        }

        $material = $this->repo->findMaterialById($materialId);

        if (!$material) {
            Response::notFound('Material not found');
            return;
        }

        if ((int) $material['course_id'] !== $courseId) {
            Response::badRequest('Material does not belong to this class subject');
            return;
        }

        if (!AccessControl::isSuperAdmin($user)
            && (int) $material['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Material not found');
            return;
        }

        $studentId = isset($user['student_id']) ? (int) $user['student_id'] : 0;
        if ($studentId <= 0) {
            $studentId = $this->repo->getStudentIdByUserId((int) $user['user_id']) ?? 0;
        }

        if ($studentId <= 0) {
            Response::forbidden('Unable to resolve student profile for completion tracking');
            return;
        }

        if (!$this->repo->isStudentEnrolledInCourse($courseId, $studentId)) {
            Response::forbidden('You are not actively enrolled in this class subject');
            return;
        }

        $body = json_decode(file_get_contents('php://input'), true) ?: [];
        $source = strtolower((string) ($body['source'] ?? 'open'));
        if (!in_array($source, ['open', 'preview', 'download'], true)) {
            $source = 'open';
        }

        $ok = $this->repo->markMaterialCompleted($materialId, $studentId, $source);

        if (!$ok) {
            Response::serverError('Failed to track material completion');
            return;
        }

        Response::success([
            'message' => 'Material completion tracked successfully',
            'tracked' => true,
        ]);
    }

    /**
     * Get required-material completion progress report for a class subject.
     */
    public function getRequiredMaterialProgress(array $user, int $id): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        if (!$roleMiddleware->requireRole(['admin', 'teacher', 'super_admin'])) {
            return;
        }

        $classSubject = $this->repo->findById($id);

        if (!$classSubject) {
            Response::notFound('Class subject not found');
            return;
        }

        if (!AccessControl::isSuperAdmin($user)
            && (int) $classSubject['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Class subject not found');
            return;
        }

        if ($roleMiddleware->isTeacher() && !$roleMiddleware->isAdmin()
            && (int) ($classSubject['teacher_id'] ?? 0) !== (int) ($user['teacher_id'] ?? 0)) {
            Response::forbidden('You can only access required-progress for your own class subjects');
            return;
        }

        $rows = $this->repo->getRequiredMaterialProgress($id);

        $totalRequired = count($rows);
        $totalCompleted = 0;
        $totalRequiredSlots = 0;

        foreach ($rows as &$row) {
            $completed = (int) ($row['completed_students'] ?? 0);
            $total = (int) ($row['total_students'] ?? 0);
            $row['completion_rate'] = $total > 0 ? round(($completed / $total) * 100, 2) : 0.0;

            $totalCompleted += $completed;
            $totalRequiredSlots += $total;
        }
        unset($row);

        Response::success([
            'course_id' => $id,
            'summary' => [
                'required_materials' => $totalRequired,
                'completed_slots' => $totalCompleted,
                'total_slots' => $totalRequiredSlots,
                'completion_rate' => $totalRequiredSlots > 0 ? round(($totalCompleted / $totalRequiredSlots) * 100, 2) : 0.0,
            ],
            'data' => $rows,
        ]);
    }

    /**
     * Get content for a class subject
     */
    public function getContent(array $user, int $id): void
    {
        $classSubject = $this->repo->findById($id);

        if (!$classSubject) {
            Response::notFound('Class subject not found');
            return;
        }

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $classSubject['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Class subject not found');
            return;
        }

        $content = $this->repo->getContents($id);

        Response::success(['data' => $content]);
    }

    /**
     * Create content for a class subject
     */
    public function createContent(array $user, int $id): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        if (!$roleMiddleware->requireRole(['admin', 'teacher', 'super_admin'])) {
            return;
        }

        $classSubject = $this->repo->findById($id);

        if (!$classSubject) {
            Response::notFound('Class subject not found');
            return;
        }

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $classSubject['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Class subject not found');
            return;
        }

        // Teachers can only add content to their own class subjects
        if ($roleMiddleware->isTeacher() && !$roleMiddleware->isAdmin()
            && $classSubject['teacher_id'] != ($user['teacher_id'] ?? 0)) {
            Response::forbidden('You can only add content to your own class subjects');
            return;
        }

        $data = json_decode(file_get_contents('php://input'), true);

        if (!is_array($data)) {
            Response::error('Invalid JSON payload', 400);
            return;
        }

        $data['course_id'] = $id;
        $data['created_by'] = $user['user_id'];

        $validator = new Validator($data);
        $validator->required(['title', 'section_id'])
            ->maxLength('title', 200)
            ->numeric('section_id');

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        $contentId = $this->repo->createContent($data);

        if ($contentId) {
            Response::success([
                'message' => 'Content created successfully',
                'content_id' => $contentId
            ], 201);
        } else {
            Response::serverError('Failed to create content. Ensure the section exists.');
        }
    }

    /**
     * Update content for a class subject
     */
    public function updateContent(array $user, int $courseId, int $contentId): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        if (!$roleMiddleware->requireRole(['admin', 'teacher', 'super_admin'])) {
            return;
        }

        // Check if the content exists
        $content = $this->repo->findContentById($contentId);

        if (!$content) {
            Response::notFound('Content not found');
            return;
        }

        // Check if content belongs to the course
        if ($content['course_id'] != $courseId) {
            Response::badRequest('Content does not belong to this class subject');
            return;
        }

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $content['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Content not found');
            return;
        }

        // Teachers can only update content for their own class subjects
        $classSubject = $this->repo->findById($courseId);
        if ($roleMiddleware->isTeacher() && !$roleMiddleware->isAdmin()
            && ($classSubject['teacher_id'] ?? 0) != ($user['teacher_id'] ?? 0)) {
            Response::forbidden('You can only update content for your own class subjects');
            return;
        }

        $data = json_decode(file_get_contents('php://input'), true);

        if (!is_array($data)) {
            Response::error('Invalid JSON payload', 400);
            return;
        }

        $validator = new Validator($data);

        // Validate if fields are present
        if (isset($data['title'])) {
            $validator->maxLength('title', 200);
        }

        if (isset($data['section_id'])) {
            $validator->numeric('section_id');
        }

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        $success = $this->repo->updateContent($contentId, $data);

        if ($success) {
            Response::success(['message' => 'Content updated successfully']);
        } else {
            Response::serverError('Failed to update content');
        }
    }

    /**
     * Delete content for a class subject
     */
    public function deleteContent(array $user, int $courseId, int $contentId): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        if (!$roleMiddleware->requireRole(['admin', 'teacher', 'super_admin'])) {
            return;
        }

        // Check if the content exists
        $content = $this->repo->findContentById($contentId);

        if (!$content) {
            Response::notFound('Content not found');
            return;
        }

        // Check if content belongs to the course
        if ($content['course_id'] != $courseId) {
            Response::badRequest('Content does not belong to this class subject');
            return;
        }

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $content['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Content not found');
            return;
        }

        // Teachers can only delete content for their own class subjects
        $classSubject = $this->repo->findById($courseId);
        if ($roleMiddleware->isTeacher() && !$roleMiddleware->isAdmin()
            && ($classSubject['teacher_id'] ?? 0) != ($user['teacher_id'] ?? 0)) {
            Response::forbidden('You can only delete content for your own class subjects');
            return;
        }

        $success = $this->repo->deleteContent($contentId);

        if ($success) {
            Response::success(['message' => 'Content deleted successfully']);
        } else {
            Response::serverError('Failed to delete content');
        }
    }

    /**
     * Get assessments for a class subject
     */
    public function getAssessments(array $user, int $id): void
    {
        $classSubject = $this->repo->findById($id);

        if (!$classSubject) {
            Response::notFound('Class subject not found');
            return;
        }

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $classSubject['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Class subject not found');
            return;
        }

        $assessments = $this->repo->getAssessments($id);

        Response::success(['data' => $assessments]);
    }

    /**
     * Get schedules for a class subject
     */
    public function getSchedules(array $user, int $id): void
    {
        $classSubject = $this->repo->findById($id);

        if (!$classSubject) {
            Response::notFound('Class subject not found');
            return;
        }

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $classSubject['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Class subject not found');
            return;
        }

        $schedules = $this->repo->getSchedules($id);

        Response::success(['data' => $schedules]);
    }

    /**
     * Create a schedule for a class subject
     */
    public function createSchedule(array $user, int $id): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        if (!$roleMiddleware->requireRole(['admin', 'super_admin'])) {
            return;
        }

        $classSubject = $this->repo->findById($id);

        if (!$classSubject) {
            Response::notFound('Class subject not found');
            return;
        }

        // Check authorization - institution level
        if (!AccessControl::isSuperAdmin($user)
            && (int) $classSubject['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Class subject not found');
            return;
        }

        $data = json_decode(file_get_contents('php://input'), true);

        if (!is_array($data)) {
            Response::error('Invalid JSON payload', 400);
            return;
        }

        $data['course_id'] = $id;
        $data['institution_id'] = $classSubject['institution_id'] ?? ($user['institution_id'] ?? null);

        $validator = new Validator($data);
        $validator->required(['day_of_week', 'start_time', 'end_time'])
            ->maxLength('day_of_week', 20);

        if (isset($data['period_label'])) {
            $validator->maxLength('period_label', 50);
        }

        if (isset($data['status'])) {
            $validator->in('status', ['active', 'inactive']);
        }

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        $slotExists = $this->repo->scheduleSlotExists(
            $id,
            (string) ($data['day_of_week'] ?? ''),
            (string) ($data['start_time'] ?? ''),
            (string) ($data['end_time'] ?? '')
        );

        if ($slotExists) {
            Response::error('Duplicate schedule: this class subject already has this day and time slot.', 409);
            return;
        }

        $scheduleId = $this->repo->createSchedule($data);

        if ($scheduleId) {
            $this->notifyScheduleChanged((int) ($data['institution_id'] ?? 0), $id, 'created');
            Response::success([
                'message' => 'Schedule created successfully',
                'schedule_id' => $scheduleId
            ], 201);
        } else {
            Response::serverError('Failed to create schedule');
        }
    }

    /**
     * Assign teacher to a class subject
     */
    public function assignTeacher(array $user, int $id): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        if (!$roleMiddleware->requireRole(['admin', 'super_admin'])) {
            return;
        }

        $classSubject = $this->repo->findById($id);

        if (!$classSubject) {
            Response::notFound('Class subject not found');
            return;
        }

        // Check authorization
        if (!AccessControl::isSuperAdmin($user)
            && (int) $classSubject['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Class subject not found');
            return;
        }

        $data = json_decode(file_get_contents('php://input'), true);

        if (!is_array($data)) {
            Response::error('Invalid JSON payload', 400);
            return;
        }

        $validator = new Validator($data);
        $validator->required(['teacher_id'])->numeric('teacher_id');

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        $teacher = $this->teacherRepo->findById((int) $data['teacher_id']);
        if (!$teacher) {
            Response::notFound('Teacher not found');
            return;
        }

        if (!AccessControl::isSuperAdmin($user)
            && (int) $teacher['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Teacher not found');
            return;
        }

        $success = $this->repo->assignTeacher($id, $data['teacher_id']);

        if ($success) {
            Response::success(['message' => 'Teacher assigned successfully']);
        } else {
            Response::serverError('Failed to assign teacher');
        }
    }

    /**
     * Update a schedule for a class subject
     */
    public function updateSchedule(array $user, int $courseId, int $scheduleId): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        if (!$roleMiddleware->requireRole(['admin', 'super_admin'])) {
            return;
        }

        // Check if schedule exists and belongs to course
        $schedule = $this->repo->findScheduleById($scheduleId);
        if (!$schedule) {
            Response::notFound('Schedule not found');
            return;
        }

        if ($schedule['course_id'] != $courseId) {
            Response::badRequest('Schedule does not belong to this class subject');
            return;
        }

        // Check authorization - institution level
        if (!AccessControl::isSuperAdmin($user)
            && (int) $schedule['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Schedule not found');
            return;
        }

        $data = json_decode(file_get_contents('php://input'), true);

        if (!is_array($data)) {
            Response::error('Invalid JSON payload', 400);
            return;
        }

        $validator = new Validator($data);
        if (isset($data['day_of_week'])) {
            $validator->maxLength('day_of_week', 20);
        }

        if (isset($data['period_label'])) {
            $validator->maxLength('period_label', 50);
        }

        if (isset($data['status'])) {
            $validator->in('status', ['active', 'inactive']);
        }

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        $success = $this->repo->updateSchedule($scheduleId, $data);

        if ($success) {
            $this->notifyScheduleChanged((int) ($schedule['institution_id'] ?? 0), $courseId, 'updated');
            Response::success(['message' => 'Schedule updated successfully']);
        } else {
            Response::serverError('Failed to update schedule');
        }
    }

    /**
     * Delete a schedule for a class subject
     */
    public function deleteSchedule(array $user, int $courseId, int $scheduleId): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        if (!$roleMiddleware->requireRole(['admin', 'super_admin'])) {
            return;
        }

        // Check if schedule exists and belongs to course
        $schedule = $this->repo->findScheduleById($scheduleId);
        if (!$schedule) {
            Response::notFound('Schedule not found');
            return;
        }

        if ($schedule['course_id'] != $courseId) {
            Response::badRequest('Schedule does not belong to this class subject');
            return;
        }

        // Check authorization - institution level
        if (!AccessControl::isSuperAdmin($user)
            && (int) $schedule['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Schedule not found');
            return;
        }

        $success = $this->repo->deleteSchedule($scheduleId);

        if ($success) {
            Response::success(['message' => 'Schedule deleted successfully']);
        } else {
            Response::serverError('Failed to delete schedule');
        }
    }
}

