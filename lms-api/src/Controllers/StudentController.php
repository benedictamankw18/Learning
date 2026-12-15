<?php

namespace App\Controllers;

use App\Utils\Response;
use App\Utils\StudentId;
use App\Utils\Validator;
use App\Utils\UuidHelper;
use App\Utils\CredentialGenerator;
use App\Repositories\StudentRepository;
use App\Repositories\UserRepository;
use App\Repositories\ClassRepository;
use App\Repositories\CourseRepository;
use App\Repositories\InstitutionRepository;
use App\Middleware\RoleMiddleware;
use App\Security\AccessControl;

class StudentController
{
    private StudentRepository $studentRepo;
    private UserRepository $userRepo;
    private ClassRepository $classRepo;
    private CourseRepository $courseRepo;
    private InstitutionRepository $institutionRepo;

    public function __construct()
    {
        $this->studentRepo = new StudentRepository();
        $this->userRepo    = new UserRepository();
        $this->classRepo   = new ClassRepository();
        $this->courseRepo  = new CourseRepository();
        $this->institutionRepo = new InstitutionRepository();
    }

    public function index(array $user): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        if (!$roleMiddleware->hasRole(['admin', 'teacher'])) {
            Response::forbidden('Only admins and teachers can view all students');
            return;
        }

        $page  = (int) ($_GET['page']  ?? 1);
        $limit = (int) ($_GET['limit'] ?? 20);

        // Multi-tenant: restrict to the user's institution unless super_admin
        if ($user['role'] === 'super_admin') {
            $institutionId = isset($_GET['institution_id']) ? (int) $_GET['institution_id'] : null;
        } else {
            $institutionId = (int) $user['institution_id'];
        }

        $classId   = isset($_GET['class_id'])   ? (int) $_GET['class_id']   : null;
        $programId = isset($_GET['program_id']) ? (int) $_GET['program_id'] : null;
        $status    = $_GET['status'] ?? null;
        $search    = $_GET['search'] ?? null;

        $students = $this->studentRepo->getAll($page, $limit, $institutionId, $classId, $programId, $status, $search);
        $total    = $this->studentRepo->count($institutionId, $classId, $programId, $status, $search);

        Response::paginated($students, $total, $page, $limit);
    }

    /**
     * Toggle student active/inactive status
     * PUT /api/students/{uuid}/status
     */
    public function toggleStatus(array $user, string $uuid): void
    {
        $sanitizedUuid = UuidHelper::sanitize($uuid);
        if (!$sanitizedUuid) {
            Response::badRequest('Invalid UUID format');
            return;
        }

        $roleMiddleware = new RoleMiddleware($user);
        if (!$roleMiddleware->requireRole('admin')) {
            return;
        }

        $student = $this->studentRepo->findByUuid($sanitizedUuid);
        if (!$student) {
            Response::notFound('Student not found');
            return;
        }

        // Multi-tenant check
        if (!AccessControl::isSuperAdmin($user)
            && (int) $student['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Student not found');
            return;
        }

        $data = json_decode(file_get_contents('php://input'), true) ?? [];
        $newStatus = $data['status'] ?? (($student['status'] === 'active') ? 'inactive' : 'active');

        if (!in_array($newStatus, ['active', 'inactive', 'withdrawn', 'completed'], true)) {
            Response::badRequest('Invalid status value');
            return;
        }

        $isActive = ($newStatus === 'active') ? 1 : 0;
        $this->userRepo->update($student['user_id'], ['is_active' => $isActive]);

        $updateData = ['status' => $newStatus];
        if ($newStatus === 'completed') {
            $updateData['completion_date'] = date('Y-m-d H:i:s');
        }

        if ($this->studentRepo->update($student['student_id'], $updateData)) {
            Response::success(['message' => 'Status updated', 'status' => $newStatus]);
        } else {
            Response::serverError('Failed to update status');
        }
    }

    /**
     * Mark student as completed/graduated
     * PUT /students/{uuid}/complete
     */
    public function complete(array $user, string $uuid): void
    {
        $sanitizedUuid = UuidHelper::sanitize($uuid);
        if (!$sanitizedUuid) {
            Response::badRequest('Invalid UUID format');
            return;
        }

        $roleMiddleware = new RoleMiddleware($user);
        if (!$roleMiddleware->requireRole('admin')) {
            return;
        }

        $student = $this->studentRepo->findByUuid($sanitizedUuid);
        if (!$student) {
            Response::notFound('Student not found');
            return;
        }

        if (!AccessControl::isSuperAdmin($user)
            && (int) $student['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Student not found');
            return;
        }

        $data = json_decode(file_get_contents('php://input'), true) ?? [];
        $completionDate = !empty($data['completion_date']) ? (string) $data['completion_date'] : date('Y-m-d H:i:s');

        $this->userRepo->update($student['user_id'], ['is_active' => 0]);

        if ($this->studentRepo->update($student['student_id'], [
            'status' => 'completed',
            'completion_date' => $completionDate,
        ])) {
            Response::success([
                'message' => 'Student marked as completed',
                'status' => 'completed',
                'completion_date' => $completionDate,
            ]);
            return;
        }

        Response::serverError('Failed to mark student as completed');
    }

    public function show(array $user, string $uuid): void
    {
        $sanitizedUuid = UuidHelper::sanitize($uuid);
        if (!$sanitizedUuid) {
            Response::badRequest('Invalid UUID format');
            return;
        }

        $roleMiddleware = new RoleMiddleware($user);

        $student = $this->studentRepo->findByUuid($sanitizedUuid);

        if (!$student) {
            Response::notFound('Student not found');
            return;
        }

        // Students can only view their own profile
        if (AccessControl::hasRole($user, 'student') && (int) $student['user_id'] !== (int) $user['user_id']) {
            Response::forbidden('You can only view your own profile');
            return;
        }

        // Admins and teachers are confined to their own institution.
        if (!AccessControl::isSuperAdmin($user)
            && AccessControl::hasRole($user, ['admin', 'teacher'])
            && (int) $student['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Student not found');
            return;
        }

        Response::success($student);
    }

    public function create(array $user): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        if (!$roleMiddleware->requireRole('admin')) {
            return;
        }

        $data = json_decode(file_get_contents('php://input'), true);
        if (!is_array($data)) {
            Response::badRequest('Invalid JSON payload');
            return;
        }

        // Add institution_id for multi-tenant support
        if ($user['role'] !== 'super_admin') {
            $data['institution_id'] = $user['institution_id'];
        }

        $institutionId = isset($data['institution_id']) ? (int) $data['institution_id'] : null;

        // fixerMarker: 2026-12-15 csv-auto-credentials
        $firstName = trim((string) ($data['first_name'] ?? ''));
        $lastName = trim((string) ($data['last_name'] ?? ''));
        $username = trim((string) ($data['username'] ?? ''));
        $email = trim((string) ($data['email'] ?? ''));
        $password = trim((string) ($data['password'] ?? ''));
        $generated = ['username' => false, 'email' => false, 'password' => false];

        $settings = $institutionId ? (new InstitutionRepository())->getSettings((int) $institutionId) : null;
        $domain = CredentialGenerator::normalizeDomain($settings['school_email_domain'] ?? null);
        $defaultPassword = CredentialGenerator::defaultPassword($settings['default_user_password'] ?? null);

        if ($username === '' && $email !== '') {
            $username = (string) preg_replace('/@.+$/', '', $email);
            $generated['username'] = true;
        }
        if ($firstName === '' && $lastName === '' && $email !== '') {
            $firstName = (string) preg_replace('/@.+$/', '', $email);
        }
        if ($username === '') {
            $username = CredentialGenerator::generateUsername($firstName, $lastName, function (string $candidate) use ($institutionId): bool {
                return $this->userRepo->isUsernameTaken($candidate, $institutionId);
            });
            $generated['username'] = true;
        }
        if ($email === '') {
            $email = CredentialGenerator::generateEmail($firstName, $lastName, $domain, function (string $candidate): bool {
                return $this->userRepo->isEmailTaken($candidate);
            });
            $generated['email'] = true;
        }
        if ($password === '') {
            $password = $defaultPassword;
            $generated['password'] = true;
        }

        $data['first_name'] = $firstName;
        $data['last_name'] = $lastName;
        $data['username'] = $username;
        $data['email'] = $email;
        $data['password'] = $password;

        $validator = new Validator($data);
        $validator->required(['username', 'email', 'password', 'first_name', 'last_name'])
            ->email('email')
            ->min('password', 8);

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        // Student IDs are optional. When the form or CSV leaves the column
        // blank, derive the school prefix (e.g. PSHST-2026-0001) instead of
        // falling back to a generic "STU" value.
        $data['student_id_number'] = trim((string) ($data['student_id_number'] ?? ''));
        if ($data['student_id_number'] === '') {
            if ($institutionId === null || $institutionId <= 0) {
                Response::validationError([
                    'student_id_number' => 'An institution is required to generate a student ID',
                ]);
                return;
            }
            $data['student_id_number'] = $this->nextStudentIdNumber($institutionId);
        }

        // Check for duplicate username / email before attempting the INSERT
        $duplicates = [];
        if ($this->userRepo->isUsernameTaken($data['username'], $institutionId)) {
            $duplicates['username'] = 'Username is already taken';
        }
        if ($this->userRepo->isEmailTaken($data['email'])) {
            $duplicates['email'] = 'Email address is already in use';
        }
        if ($this->studentRepo->isStudentIdTaken($data['student_id_number'], $institutionId)) {
            $duplicates['student_id_number'] = 'Student ID is already in use';
        }
        if (!empty($duplicates)) {
            Response::validationError($duplicates);
            return;
        }

        // fixerMarker: 2026-12-11 student-import-class-code
        // Accept class_code (preferred in CSV import) and resolve to class_id.
        $classCode = trim((string) ($data['class_code'] ?? ''));
        if (empty($data['class_id']) && $classCode !== '') {
            $lookupInstitutionId = $institutionId ?? (int) ($user['institution_id'] ?? 0);
            if ($lookupInstitutionId <= 0) {
                Response::validationError(['class_code' => 'An institution is required to resolve class code']);
                return;
            }

            $classByCode = $this->classRepo->findByCode($lookupInstitutionId, $classCode);
            if (!$classByCode) {
                Response::validationError(['class_code' => 'Selected class code does not exist']);
                return;
            }

            $data['class_id'] = (int) $classByCode['class_id'];
        }

        // Validate class_id if provided
        if (!empty($data['class_id'])) {
            $class = $this->classRepo->findById((int) $data['class_id']);
            if (!$class) {
                Response::validationError(['class_id' => 'Selected class does not exist']);
                return;
            }

            if ($user['role'] !== 'super_admin' && (int) $class['institution_id'] !== (int) $user['institution_id']) {
                Response::forbidden('Selected class belongs to a different institution');
                return;
            }
        }

        // Create user first
        $userId = $this->userRepo->create($data);

        if (!$userId) {
            Response::serverError('Failed to create user');
            return;
        }

        // Create the student profile before assigning the role. assignRole()
        // ensures a profile exists for student-like roles, so doing it first
        // would create a second, conflicting row.
        $studentId = $this->studentRepo->create($userId, $data);

        if (!$studentId) {
            if ($this->studentRepo->findByUserId($userId)) {
                Response::validationError(['email' => ['A student profile already exists for this user account']]);
                return;
            }
            Response::serverError('Failed to create student profile');
            return;
        }

        // Assign student role (profile creation is now a no-op)
        $studentRole = $this->userRepo->getRoleByName('student');
        if ($studentRole) {
            $this->userRepo->assignRole($userId, (int) $studentRole['role_id']);
        } else {
            $this->userRepo->assignRole($userId, 4);
        }

        $student = $this->studentRepo->findById($studentId);
        if (is_array($student) && ($generated['username'] || $generated['email'] || $generated['password'])) {
            $student['generated_credentials'] = [
                'username' => $student['username'] ?? $username,
                'email' => $student['email'] ?? $email,
                'password' => $generated['password'] ? $password : '',
                'generated_username' => $generated['username'],
                'generated_email' => $generated['email'],
                'generated_password' => $generated['password'],
            ];
        }

        Response::success($student, 201);
    }

    public function update(array $user, string $uuid): void
    {
        $sanitizedUuid = UuidHelper::sanitize($uuid);
        if (!$sanitizedUuid) {
            Response::badRequest('Invalid UUID format');
            return;
        }

        $roleMiddleware = new RoleMiddleware($user);

        $student = $this->studentRepo->findByUuid($sanitizedUuid);

        if (!$student) {
            Response::notFound('Student not found');
            return;
        }

        $studentId = $student['student_id'];

        // Students can update their own profile, admins can update any
        if (!AccessControl::isAdmin($user) && !AccessControl::isSuperAdmin($user)
            && (int) $student['user_id'] !== (int) $user['user_id']) {
            Response::forbidden('You can only update your own profile');
            return;
        }

        if (!AccessControl::isSuperAdmin($user)
            && AccessControl::hasRole($user, ['admin', 'teacher'])
            && (int) $student['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Student not found');
            return;
        }

        $data = json_decode(file_get_contents('php://input'), true);

        // Update user-table fields only
        $userFields = ['first_name', 'last_name', 'email', 'username', 'phone_number', 'phone', 'address', 'date_of_birth'];
        $updateUserData = array_intersect_key($data, array_flip($userFields));
        if (!empty($updateUserData)) {
            $this->userRepo->update($student['user_id'], $updateUserData);
        }

        // Update student-table fields only (never pass user-table columns to students)
        $studentFields = ['student_id_number', 'enrollment_date', 'class_id', 'gender', 'status',
                          'parent_name', 'parent_phone', 'parent_email', 'emergency_contact'];
        $updateStudentData = array_intersect_key($data, array_flip($studentFields));

        if (!empty($updateStudentData['class_id'])) {
            $class = $this->classRepo->findById((int) $updateStudentData['class_id']);
            if (!$class) {
                Response::validationError(['class_id' => 'Selected class does not exist']);
                return;
            }

            if ($user['role'] !== 'super_admin' && (int) $class['institution_id'] !== (int) $user['institution_id']) {
                Response::forbidden('Selected class belongs to a different institution');
                return;
            }

            if ($user['role'] !== 'super_admin' && (int) $student['institution_id'] !== (int) $user['institution_id']) {
                Response::forbidden('Access denied');
                return;
            }
        }

        if (($updateStudentData['status'] ?? null) === 'completed' && empty($updateStudentData['completion_date'])) {
            $updateStudentData['completion_date'] = date('Y-m-d H:i:s');
        }

        if (empty($updateStudentData) || $this->studentRepo->update($studentId, $updateStudentData)) {
            $updated = $this->studentRepo->findByUuid($sanitizedUuid);
            Response::success($updated);
        } else {
            Response::serverError('Failed to update student');
        }
    }

    public function getEnrolledCourses(array $user, string $uuid): void
    {
        $sanitizedUuid = UuidHelper::sanitize($uuid);
        if (!$sanitizedUuid) {
            Response::badRequest('Invalid UUID format');
            return;
        }

        $roleMiddleware = new RoleMiddleware($user);

        $student = $this->studentRepo->findByUuid($sanitizedUuid);

        if (!$student) {
            Response::notFound('Student not found');
            return;
        }

        $studentId = $student['student_id'];

        // Students can only view their own courses
        if (AccessControl::hasRole($user, 'student') && (int) $student['user_id'] !== (int) $user['user_id']) {
            Response::forbidden('You can only view your own courses');
            return;
        }

        if (!AccessControl::isSuperAdmin($user)
            && AccessControl::hasRole($user, ['admin', 'teacher'])
            && (int) $student['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Student not found');
            return;
        }

        $courses = $this->studentRepo->getEnrolledCourses($studentId);
        Response::success($courses);
    }

    public function enrollInCourse(array $user): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        $data = json_decode(file_get_contents('php://input'), true);

        $validator = new Validator($data);
        $validator->required(['course_id', 'student_id'])
            ->numeric('course_id')
            ->numeric('student_id');

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        $studentId = (int) $data['student_id'];
        $student = $this->studentRepo->findById($studentId);

        if (!$student) {
            Response::notFound('Student not found');
            return;
        }

        // Students can enroll themselves, or admin can enroll any student
        if (!AccessControl::isAdmin($user) && !AccessControl::isSuperAdmin($user)
            && (int) $student['user_id'] !== (int) $user['user_id']) {
            Response::forbidden('You can only enroll yourself');
            return;
        }

        if (!AccessControl::isSuperAdmin($user)
            && (int) $student['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Student not found');
            return;
        }

        $course = $this->courseRepo->findById((int) $data['course_id']);
        if (!$course) {
            Response::notFound('Course not found');
            return;
        }

        if (!AccessControl::isSuperAdmin($user)
            && (int) $course['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Course not found');
            return;
        }

        if ($this->studentRepo->enrollInCourse($studentId, (int) $data['course_id'])) {
            Response::success(['message' => 'Enrolled successfully'], 201);
        } else {
            Response::serverError('Failed to enroll in course');
        }
    }

    public function unenrollFromCourse(array $user, string $uuid, int $courseId): void
    {
        $sanitizedUuid = UuidHelper::sanitize($uuid);
        if (!$sanitizedUuid) {
            Response::badRequest('Invalid UUID format');
            return;
        }

        $roleMiddleware = new RoleMiddleware($user);

        $student = $this->studentRepo->findByUuid($sanitizedUuid);

        if (!$student) {
            Response::notFound('Student not found');
            return;
        }

        $studentId = $student['student_id'];

        // Only admin can unenroll students
        if (!AccessControl::isAdmin($user) && !AccessControl::isSuperAdmin($user)) {
            Response::forbidden('Only admins can unenroll students');
            return;
        }

        if (!AccessControl::isSuperAdmin($user)
            && (int) $student['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Student not found');
            return;
        }

        if ($this->studentRepo->unenrollFromCourse($studentId, $courseId)) {
            Response::success(['message' => 'Unenrolled successfully']);
        } else {
            Response::serverError('Failed to unenroll from course');
        }
    }

    /**
     * Delete (deactivate) a student
     * DELETE /api/students/{uuid}
     */
    public function delete(array $user, string $uuid): void
    {
        $sanitizedUuid = UuidHelper::sanitize($uuid);
        if (!$sanitizedUuid) {
            Response::badRequest('Invalid UUID format');
            return;
        }

        $roleMiddleware = new RoleMiddleware($user);

        // Only admins can delete students
        if (!$roleMiddleware->requireRole('admin')) {
            return;
        }

        $student = $this->studentRepo->findByUuid($sanitizedUuid);

        if (!$student) {
            Response::notFound('Student not found');
            return;
        }

        $studentId = $student['student_id'];

        if (!AccessControl::isSuperAdmin($user)
            && (int) $student['institution_id'] !== AccessControl::institutionId($user)) {
            Response::notFound('Student not found');
            return;
        }

        // Soft delete - set status to 'withdrawn'
        if ($this->studentRepo->update($studentId, ['status' => 'withdrawn'])) {
            Response::success(['message' => 'Student deactivated successfully']);
        } else {
            Response::serverError('Failed to deactivate student');
        }
    }

    /**
     * Update enrollment
     * PUT /api/enrollments/{id}
     */
    public function updateEnrollment(array $user, int $id): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        // Only admins and teachers can update enrollments
        if (!AccessControl::isAdmin($user)
            && !AccessControl::isSuperAdmin($user)
            && !AccessControl::hasRole($user, 'teacher')) {
            Response::forbidden('Only admins and teachers can update enrollments');
            return;
        }

        $enrollment = $this->studentRepo->findEnrollmentById($id);

        if (!$enrollment) {
            Response::notFound('Enrollment not found');
            return;
        }

        $enrolledStudent = $this->studentRepo->findById((int) $enrollment['student_id']);
        if (!AccessControl::isSuperAdmin($user)
            && (!$enrolledStudent
                || (int) $enrolledStudent['institution_id'] !== AccessControl::institutionId($user))) {
            Response::notFound('Enrollment not found');
            return;
        }

        $data = json_decode(file_get_contents('php://input'), true);

        $validator = new Validator($data);
        if (isset($data['status'])) {
            $validator->in('status', ['active', 'completed', 'dropped', 'suspended']);
        }
        if (isset($data['progress_percentage'])) {
            $validator->numeric('progress_percentage');
        }

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        if ($this->studentRepo->updateEnrollment($id, $data)) {
            Response::success(['message' => 'Enrollment updated successfully']);
        } else {
            Response::serverError('Failed to update enrollment');
        }
    }

    /**
     * Generate the next available student ID for this institution and year.
     * GET /api/students/generate-id
     */
    public function generateId(array $user): void
    {
        $roleMiddleware = new RoleMiddleware($user);
        if (!$roleMiddleware->hasRole(['admin', 'super_admin'])) {
            Response::forbidden('Only admins can generate student IDs');
            return;
        }

        $institutionId = (int) $user['institution_id'];
        if ($institutionId <= 0) {
            Response::validationError([
                'institution_id' => 'An institution is required to generate a student ID',
            ]);
            return;
        }

        Response::success(['next_id' => $this->nextStudentIdNumber($institutionId)]);
    }

    /**
     * Build the next student index number for an institution.
     *
     * Format: {institution initials}-{year}-{sequence}, e.g. PSHST-2026-0001.
     * Shared by the "Add student" modal and the create/import endpoint so the
     * two paths cannot drift apart.
     */
    private function nextStudentIdNumber(int $institutionId): string
    {
        $institution = $this->institutionRepo->findById($institutionId);
        $prefix = StudentId::prefixFromInstitution(
            (string) ($institution['institution_name'] ?? ''),
            (string) ($institution['institution_code'] ?? '')
        );

        $year = (int) date('Y');
        $sequence = $this->studentRepo->getNextIdSequence($institutionId, $prefix, $year);

        return StudentId::format($prefix, $year, $sequence);
    }

    /**
     * Delete enrollment (hard delete)
     * DELETE /api/enrollments/{id}
     */
    public function deleteEnrollment(array $user, int $id): void
    {
        $roleMiddleware = new RoleMiddleware($user);

        // Only admins can delete enrollments
        if (!AccessControl::isAdmin($user) && !AccessControl::isSuperAdmin($user)) {
            Response::forbidden('Only admins can delete enrollments');
            return;
        }

        $enrollment = $this->studentRepo->findEnrollmentById($id);

        if (!$enrollment) {
            Response::notFound('Enrollment not found');
            return;
        }

        if ($this->studentRepo->deleteEnrollment($id)) {
            Response::success(['message' => 'Enrollment deleted successfully']);
        } else {
            Response::serverError('Failed to delete enrollment');
        }
    }
}
