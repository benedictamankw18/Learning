<?php

namespace App\Controllers;

use App\Utils\Response;
use App\Utils\Validator;
use App\Repositories\TeacherSubjectRepository;
use App\Repositories\TeacherRepository;
use App\Repositories\SubjectRepository;
use App\Repositories\NotificationRepository;
use App\Middleware\RoleMiddleware;
use App\Security\AccessControl;

class TeacherSubjectController
{
    private TeacherSubjectRepository $teacherSubjectRepo;
    private TeacherRepository $teacherRepo;
    private SubjectRepository $subjectRepo;
    private NotificationRepository $notificationRepo;

    public function __construct()
    {
        $this->teacherSubjectRepo = new TeacherSubjectRepository();
        $this->teacherRepo = new TeacherRepository();
        $this->subjectRepo = new SubjectRepository();
        $this->notificationRepo = new NotificationRepository();
    }

    public function getTeacherSubjects(array $user, string $uuid): void
    {
        // Accept both UUID string and numeric teacher_id
        $teacher = is_numeric($uuid)
            ? $this->teacherRepo->findById((int)$uuid)
            : $this->teacherRepo->findByUuid($uuid);

        if (!$teacher) {
            Response::notFound('Teacher not found');
            return;
        }

        if (!AccessControl::isSuperAdmin($user)
            && (int) $teacher['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Teacher not found');
            return;
        }

        $subjects = $this->teacherSubjectRepo->getTeacherSubjects((int)$teacher['teacher_id']);
        Response::success($subjects);
    }

    public function getSubjectTeachers(array $user, string $subjectId): void
    {
        // Accept both UUID string and numeric subject_id
        $subject = is_numeric($subjectId)
            ? $this->subjectRepo->findById((int)$subjectId)
            : $this->subjectRepo->findByUuid($subjectId);

        if (!$subject) {
            Response::notFound('Subject not found');
            return;
        }

        if (!AccessControl::isSuperAdmin($user)
            && (int) ($subject['institution_id'] ?? 0) !== AccessControl::institutionId($user)) {
            Response::notFound('Subject not found');
            return;
        }

        $teachers = $this->teacherSubjectRepo->getSubjectTeachers((int)$subject['subject_id']);
        Response::success($teachers);
    }

    public function show(array $user, int $id): void
    {
        $teacherSubject = $this->teacherSubjectRepo->findById($id);

        if (!$teacherSubject) {
            Response::notFound('Teacher-Subject assignment not found');
            return;
        }

        $teacher = $this->teacherRepo->findById((int) $teacherSubject['teacher_id']);
        $subject = $this->subjectRepo->findById((int) $teacherSubject['subject_id']);

        if (!AccessControl::isSuperAdmin($user)
            && (($teacher && (int) $teacher['institution_id'] !== AccessControl::institutionId($user))
                || ($subject && (int) ($subject['institution_id'] ?? 0) !== AccessControl::institutionId($user)))) {
            Response::notFound('Teacher-Subject assignment not found');
            return;
        }

        Response::success($teacherSubject);
    }

    public function getMySubjectBanners(array $user): void
    {
        $roleMiddleware = new RoleMiddleware($user);
        if (!$roleMiddleware->requireRole('teacher')) {
            return;
        }

        $teacher = $this->teacherRepo->findByUserId((int) ($user['user_id'] ?? 0));
        if (!$teacher) {
            Response::notFound('Teacher profile not found');
            return;
        }

        $institutionId = (int) ($teacher['institution_id'] ?? 0);
        $rows = $this->teacherSubjectRepo->getBannersForTeacher($institutionId, (int) $teacher['teacher_id']);
        $map = [];
        foreach ($rows as $row) {
            $sid = (int) ($row['subject_id'] ?? 0);
            if ($sid > 0) {
                $map[(string) $sid] = (string) ($row['banner_url'] ?? '');
            }
        }
        Response::success(['banners' => $map]);
    }

    public function getInstitutionSubjectBanners(array $user): void
    {
        // Read-only, institution-scoped list for students/parents (and other roles).
        $institutionId = (int) AccessControl::institutionId($user);
        if ($institutionId <= 0) {
            Response::success(['banners' => []]);
            return;
        }

        $rows = $this->teacherSubjectRepo->getBannersForInstitution($institutionId);
        $banners = [];
        foreach ($rows as $row) {
            $teacherId = (int) ($row['teacher_id'] ?? 0);
            $subjectId = (int) ($row['subject_id'] ?? 0);
            $bannerUrl = trim((string) ($row['banner_url'] ?? ''));
            if ($teacherId > 0 && $subjectId > 0 && $bannerUrl !== '') {
                $banners[] = [
                    'teacher_id' => $teacherId,
                    'subject_id' => $subjectId,
                    'banner_url' => $bannerUrl,
                ];
            }
        }
        Response::success(['banners' => $banners]);
    }

    public function setMySubjectBanner(array $user): void
    {
        $roleMiddleware = new RoleMiddleware($user);
        if (!$roleMiddleware->requireRole('teacher')) {
            return;
        }

        $teacher = $this->teacherRepo->findByUserId((int) ($user['user_id'] ?? 0));
        if (!$teacher) {
            Response::notFound('Teacher profile not found');
            return;
        }

        $data = json_decode(file_get_contents('php://input'), true) ?? [];
        $validator = new Validator($data);
        $validator->required(['subject_id', 'banner_url']);
        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        $subjectId = (int) $data['subject_id'];
        $bannerUrl = trim((string) $data['banner_url']);
        if ($subjectId <= 0 || $bannerUrl === '' || strlen($bannerUrl) > 500) {
            Response::validationError(['banner_url' => ['Invalid subject or banner URL']]);
            return;
        }

        $institutionId = (int) ($teacher['institution_id'] ?? 0);

        // Ensure teacher teaches this subject in their institution (course or legacy assignment)
        if (!$this->teacherSubjectRepo->canTeachSubject($institutionId, (int) $teacher['teacher_id'], $subjectId)) {
            Response::forbidden('You are not assigned to this subject');
            return;
        }

        $ok = $this->teacherSubjectRepo->upsertSubjectBanner($institutionId, (int) $teacher['teacher_id'], $subjectId, $bannerUrl);
        if (!$ok) {
            Response::error('Failed to save subject banner', 500);
            return;
        }

        Response::success(['subject_id' => $subjectId, 'banner_url' => $bannerUrl], 'Subject banner updated');
    }

    public function deleteMySubjectBanner(array $user, string $subjectId): void
    {
        $roleMiddleware = new RoleMiddleware($user);
        if (!$roleMiddleware->requireRole('teacher')) {
            return;
        }

        $teacher = $this->teacherRepo->findByUserId((int) ($user['user_id'] ?? 0));
        if (!$teacher) {
            Response::notFound('Teacher profile not found');
            return;
        }

        $sid = (int) $subjectId;
        if ($sid <= 0) {
            Response::validationError(['subject_id' => ['Invalid subject']]);
            return;
        }

        $institutionId = (int) ($teacher['institution_id'] ?? 0);
        $this->teacherSubjectRepo->deleteSubjectBanner($institutionId, (int) $teacher['teacher_id'], $sid);
        Response::success(null, 'Subject banner removed');
    }

    public function create(array $user): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        if (!$roleMiddleware->requireRole('admin')) {
            return;
        }

        $data = json_decode(file_get_contents('php://input'), true);

        $validator = new Validator($data);
        $validator->required(['teacher_id', 'subject_id']);

        if (isset($data['assigned_date'])) {
            $validator->date('assigned_date');
        }

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        // Resolve teacher (UUID or numeric)
        $teacherIdRaw = $data['teacher_id'];
        $teacher = is_numeric($teacherIdRaw)
            ? $this->teacherRepo->findById((int)$teacherIdRaw)
            : $this->teacherRepo->findByUuid((string)$teacherIdRaw);
        if (!$teacher) {
            Response::notFound('Teacher not found');
            return;
        }
        $data['teacher_id'] = (int)$teacher['teacher_id'];

        // Resolve subject (UUID or numeric)
        $subjectIdRaw = $data['subject_id'];
        $subject = is_numeric($subjectIdRaw)
            ? $this->subjectRepo->findById((int)$subjectIdRaw)
            : $this->subjectRepo->findByUuid((string)$subjectIdRaw);
        if (!$subject) {
            Response::notFound('Subject not found');
            return;
        }

        if (!AccessControl::isSuperAdmin($user)
            && ((int) $teacher['institution_id'] !== AccessControl::institutionId($user)
                || (int) ($subject['institution_id'] ?? 0) !== AccessControl::institutionId($user))) {
            Response::forbidden('Teacher and subject must belong to your institution');
            return;
        }

        $data['subject_id'] = (int)$subject['subject_id'];

        // Check if assignment already exists
        if ($this->teacherSubjectRepo->assignmentExists($data['teacher_id'], $data['subject_id'])) {
            Response::validationError(['message' => 'This teacher is already assigned to this subject']);
            return;
        }

        $assignmentId = $this->teacherSubjectRepo->create($data);

        if ($assignmentId) {
            // Notify the teacher that they were assigned
            try {
                $teacherUserId = (int) ($teacher['user_id'] ?? 0);
                if ($teacherUserId > 0) {
                    $this->notificationRepo->create([
                        'sender_id' => (int) ($user['user_id'] ?? 0) ?: null,
                        'institution_id' => (int) ($teacher['institution_id'] ?? ($user['institution_id'] ?? 0)),
                        'user_id' => $teacherUserId,
                        'target_role' => 'teacher',
                        'title' => 'Subject Assigned',
                        'message' => 'You have been assigned to teach ' . ($subject['subject_name'] ?? 'a subject') . '.',
                        'notification_type' => 'teacher_subject_assigned',
                        'link' => '/teacher/dashboard.html#my-subjects',
                    ]);
                }
            } catch (\Throwable $e) {
                error_log('TeacherSubjectController::notify assign ' . $e->getMessage());
            }
            Response::success([
                'message' => 'Teacher-Subject assignment created successfully',
                'teacher_subject_id' => $assignmentId
            ], 201);
        } else {
            Response::serverError('Failed to create assignment');
        }
    }

    public function update(array $user, int $id): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        if (!$roleMiddleware->requireRole('admin')) {
            return;
        }

        $teacherSubject = $this->teacherSubjectRepo->findById($id);

        if (!$teacherSubject) {
            Response::notFound('Teacher-Subject assignment not found');
            return;
        }

        $teacher = $this->teacherRepo->findById((int) $teacherSubject['teacher_id']);
        $subject = $this->subjectRepo->findById((int) $teacherSubject['subject_id']);

        if (!AccessControl::isSuperAdmin($user)
            && (($teacher && (int) $teacher['institution_id'] !== AccessControl::institutionId($user))
                || ($subject && (int) ($subject['institution_id'] ?? 0) !== AccessControl::institutionId($user)))) {
            Response::notFound('Teacher-Subject assignment not found');
            return;
        }

        $data = json_decode(file_get_contents('php://input'), true);

        if (isset($data['teacher_id'])) {
            $newTeacher = is_numeric($data['teacher_id'])
                ? $this->teacherRepo->findById((int) $data['teacher_id'])
                : $this->teacherRepo->findByUuid((string) $data['teacher_id']);
            if (!$newTeacher) {
                Response::notFound('Teacher not found');
                return;
            }
            if (!AccessControl::isSuperAdmin($user)
                && (int) $newTeacher['institution_id'] !== AccessControl::institutionId($user)) {
                Response::forbidden('Teacher must belong to your institution');
                return;
            }
        }

        if (isset($data['subject_id'])) {
            $newSubject = is_numeric($data['subject_id'])
                ? $this->subjectRepo->findById((int) $data['subject_id'])
                : $this->subjectRepo->findByUuid((string) $data['subject_id']);
            if (!$newSubject) {
                Response::notFound('Subject not found');
                return;
            }
            if (!AccessControl::isSuperAdmin($user)
                && (int) ($newSubject['institution_id'] ?? 0) !== AccessControl::institutionId($user)) {
                Response::forbidden('Subject must belong to your institution');
                return;
            }
        }

        $validator = new Validator($data);
        if (isset($data['assigned_date'])) {
            $validator->date('assigned_date');
        }

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        if ($this->teacherSubjectRepo->update($id, $data)) {
            Response::success(['message' => 'Teacher-Subject assignment updated successfully']);
        } else {
            Response::serverError('Failed to update assignment');
        }
    }

    public function delete(array $user, int $id): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        if (!$roleMiddleware->requireRole('admin')) {
            return;
        }

        $teacherSubject = $this->teacherSubjectRepo->findById($id);

        if (!$teacherSubject) {
            Response::notFound('Teacher-Subject assignment not found');
            return;
        }

        $teacher = $this->teacherRepo->findById((int) $teacherSubject['teacher_id']);
        $subject = $this->subjectRepo->findById((int) $teacherSubject['subject_id']);

        if (!AccessControl::isSuperAdmin($user)
            && (($teacher && (int) $teacher['institution_id'] !== AccessControl::institutionId($user))
                || ($subject && (int) ($subject['institution_id'] ?? 0) !== AccessControl::institutionId($user)))) {
            Response::notFound('Teacher-Subject assignment not found');
            return;
        }

        if ($this->teacherSubjectRepo->delete($id)) {
            try {
                $teacherUserId = (int) ($teacherSubject['user_id'] ?? 0);
                $subjectName = '';
                if (!empty($teacherSubject['subject_id'])) {
                    $s = $this->subjectRepo->findById((int) $teacherSubject['subject_id']);
                    $subjectName = $s['subject_name'] ?? '';
                }
                if ($teacherUserId > 0) {
                    $this->notificationRepo->create([
                        'sender_id' => (int) ($user['user_id'] ?? 0) ?: null,
                        'institution_id' => (int) ($teacherSubject['institution_id'] ?? ($user['institution_id'] ?? 0)),
                        'user_id' => $teacherUserId,
                        'target_role' => 'teacher',
                        'title' => 'Subject Unassigned',
                        'message' => 'You have been unassigned from ' . ($subjectName ?: 'a subject') . '.',
                        'notification_type' => 'teacher_subject_unassigned',
                        'link' => '/teacher/dashboard.html#my-subjects',
                    ]);
                }
            } catch (\Throwable $e) {
                error_log('TeacherSubjectController::notify unassign ' . $e->getMessage());
            }
            Response::success(['message' => 'Teacher-Subject assignment deleted successfully']);
        } else {
            Response::serverError('Failed to delete assignment');
        }
    }
}
