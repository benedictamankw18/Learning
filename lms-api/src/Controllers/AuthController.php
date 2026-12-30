<?php

namespace App\Controllers;

use App\Utils\Response;
use App\Utils\SubscriptionDate;
use App\Utils\Validator;
use App\Utils\JWTHandler;
use App\Repositories\UserRepository;
use App\Repositories\LoginActivityRepository;
use App\Repositories\RefreshTokenRepository;
use App\Repositories\InstitutionRepository;
use App\Repositories\SystemSettingsRepository;
use App\Repositories\StudentRepository;
use App\Repositories\ParentRepository;
use App\Repositories\ClassRepository;
use App\Services\EmailService;
use App\Services\MfaService;
use App\Config\Database;
use App\Utils\CredentialGenerator;
use App\Utils\StudentId;

class AuthController
{
    private UserRepository $userRepo;
    private LoginActivityRepository $loginActivityRepo;
    private RefreshTokenRepository $refreshTokenRepo;
    private JWTHandler $jwtHandler;
    private EmailService $emailService;
    private InstitutionRepository $institutionRepo;
    private SystemSettingsRepository $systemSettingsRepo;
    private StudentRepository $studentRepo;
    private ParentRepository $parentRepo;
    private ClassRepository $classRepo;
    private MfaService $mfaService;

    public function __construct()
    {
        $this->userRepo = new UserRepository();
        $this->loginActivityRepo = new LoginActivityRepository();
        $this->refreshTokenRepo = new RefreshTokenRepository();
        $this->jwtHandler = new JWTHandler();
        $this->emailService = new EmailService();
        $this->institutionRepo = new InstitutionRepository();
        $this->systemSettingsRepo = new SystemSettingsRepository();
        $this->studentRepo = new StudentRepository();
        $this->parentRepo = new ParentRepository();
        $this->classRepo = new ClassRepository();
        $this->mfaService = new MfaService();
    }

    /**
     * Public endpoint: validate institution code and return safe registration options.
     */
    public function registrationOptions(): void
    {
        $data = json_decode(file_get_contents('php://input'), true);
        if (!is_array($data)) {
            $data = $_GET;
        }

        $institutionCode = trim((string) ($data['institution_code'] ?? ''));
        $role = strtolower(trim((string) ($data['role'] ?? 'student')));

        if ($institutionCode === '') {
            Response::validationError(['institution_code' => 'Institution code is required']);
            return;
        }
        if (!in_array($role, ['parent', 'student'], true)) {
            Response::validationError(['role' => 'Only parent or student self-registration is allowed']);
            return;
        }

        $globalSettings = $this->systemSettingsRepo->getSettings();
        if (empty($globalSettings['allow_registration'])) {
            Response::forbidden('Public self-registration is disabled');
            return;
        }

        $institution = $this->institutionRepo->findByInstitutionCode($institutionCode);
        if (!$institution) {
            Response::notFound('Invalid institution code');
            return;
        }

        $institutionId = (int) $institution['institution_id'];
        $settings = $this->institutionRepo->getSettings($institutionId) ?: [];
        $featureEnabled = $role === 'parent'
            ? !empty($settings['allow_parent_registration'])
            : !empty($settings['allow_student_self_enrollment']);

        $classes = [];
        if ($role === 'student' && $featureEnabled) {
            try {
                $db = Database::getInstance()->getConnection();
                $stmt = $db->prepare(
                    "SELECT class_id, class_name, class_code, section
                     FROM classes
                     WHERE institution_id = :institution_id
                       AND (status = 'active' OR status IS NULL OR status = '')
                     ORDER BY class_name ASC, section ASC"
                );
                $stmt->execute(['institution_id' => $institutionId]);
                $rows = $stmt->fetchAll(\PDO::FETCH_ASSOC) ?: [];
                foreach ($rows as $row) {
                    $classes[] = [
                        'class_id' => (int) $row['class_id'],
                        'class_name' => (string) ($row['class_name'] ?? ''),
                        'class_code' => (string) ($row['class_code'] ?? ''),
                        'section' => (string) ($row['section'] ?? ''),
                    ];
                }
            } catch (\Throwable $e) {
                error_log('Registration options class lookup error: ' . $e->getMessage());
            }
        }

        Response::success([
            'institution' => [
                'institution_name' => (string) ($institution['institution_name'] ?? $institution['name'] ?? ''),
                'institution_code' => (string) ($institution['institution_code'] ?? $institutionCode),
            ],
            'role' => $role,
            'registration_enabled' => (bool) $featureEnabled,
            'classes' => $classes,
        ]);
    }

    public function register(): void
    {
        $globalSettings = $this->systemSettingsRepo->getSettings();
        if (empty($globalSettings['allow_registration'])) {
            Response::forbidden('Public self-registration is disabled');
            return;
        }

        $data = json_decode(file_get_contents('php://input'), true);
        if (!is_array($data)) {
            Response::badRequest('Invalid registration payload');
            return;
        }

        $role = strtolower(trim((string) ($data['role'] ?? '')));
        if (!in_array($role, ['parent', 'student'], true)) {
            Response::validationError(['role' => 'Only parent or student self-registration is allowed']);
            return;
        }

        $validator = new Validator($data);
        $required = ['institution_code', 'role', 'password', 'first_name', 'last_name'];
        if ($role === 'student') {
            $required[] = 'email';
        }
        if ($role === 'parent') {
            $required[] = 'phone_number';
        }
        $validator->required($required);
        $email = strtolower(trim((string) ($data['email'] ?? '')));
        if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            Response::validationError(['email' => 'Invalid email address']);
            return;
        }
        if ($role === 'student' && $email === '') {
            Response::validationError(['email' => 'Email is required']);
            return;
        }
        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }
        if (strlen((string) $data['password']) < 8) {
            Response::validationError(['password' => 'Password must be at least 8 characters']);
            return;
        }
        if (array_key_exists('confirm_password', $data)
            && (string) $data['confirm_password'] !== (string) $data['password']) {
            Response::validationError(['confirm_password' => 'Passwords do not match']);
            return;
        }

        $institution = $this->institutionRepo->findByInstitutionCode(trim((string) $data['institution_code']));
        if (!$institution) {
            Response::badRequest('Invalid institution code');
            return;
        }
        $institutionId = (int) $institution['institution_id'];
        $settings = $this->institutionRepo->getSettings($institutionId) ?: [];
        $featureEnabled = $role === 'parent'
            ? !empty($settings['allow_parent_registration'])
            : !empty($settings['allow_student_self_enrollment']);
        if (!$featureEnabled) {
            Response::forbidden("Self-registration as {$role} is disabled for this institution");
            return;
        }

        if ($email !== '' && $this->userRepo->findByEmail($email)) {
            Response::badRequest('Email already exists');
            return;
        }

        $firstName = trim((string) $data['first_name']);
        $lastName = trim((string) $data['last_name']);
        $phoneNumber = trim((string) ($data['phone_number'] ?? ''));

        $requestedUsername = trim((string) ($data['username'] ?? ''));
        if ($role === 'parent' && $requestedUsername === '' && $phoneNumber !== '') {
            $requestedUsername = preg_replace('/\s+/', '', $phoneNumber);
        }
        if ($role === 'student' || $requestedUsername === '' || strtolower($requestedUsername) === 'auto-generated') {
            $username = CredentialGenerator::generateUsername($firstName, $lastName, function (string $candidate): bool {
                return (bool) $this->userRepo->findByUsername($candidate);
            });
        } else {
            $username = $requestedUsername;
        }

        if ($this->userRepo->findByUsername($username)) {
            Response::badRequest('Username already exists');
            return;
        }

        $classId = null;
        if ($role === 'student') {
            $classIdRaw = $data['class_id'] ?? null;
            if ($classIdRaw !== null && $classIdRaw !== '') {
                $classId = (int) $classIdRaw;
                $classRow = $this->classRepo->findById($classId);
                if (!$classRow || (int) ($classRow['institution_id'] ?? 0) !== $institutionId) {
                    Response::validationError(['class_id' => 'Invalid class selected']);
                    return;
                }
            }
        }

        $requireVerification = ($email !== '')
            && (!empty($globalSettings['require_verification']) || !empty($settings['require_email_verification']));
        $verificationToken = $requireVerification ? bin2hex(random_bytes(32)) : null;
        $userData = [
            'institution_id' => $institutionId,
            'username' => $username,
            'email' => $email !== '' ? $email : null,
            'password' => (string) $data['password'],
            'first_name' => $firstName,
            'last_name' => $lastName,
            'phone_number' => $phoneNumber,
            'gender' => trim((string) ($data['gender'] ?? '')) ?: null,
            'date_of_birth' => trim((string) ($data['date_of_birth'] ?? '')) ?: null,
            'address' => trim((string) ($data['address'] ?? '')) ?: null,
            'is_active' => 1,
            'is_email_verified' => $requireVerification ? 0 : 1,
            'email_verification_token_hash' => $verificationToken ? hash('sha256', $verificationToken) : null,
            'email_verification_expires_at' => $verificationToken ? date('Y-m-d H:i:s', time() + 86400) : null,
        ];

        $userId = $this->userRepo->create($userData);
        if (!$userId) {
            Response::serverError('Failed to create account');
            return;
        }

        $roleRecord = $this->userRepo->getRoleByName($role);
        if (!$roleRecord || !$this->userRepo->assignRole($userId, (int) $roleRecord['role_id'])) {
            Response::serverError('Failed to assign the account role');
            return;
        }

        if ($role === 'student') {
            $existingStudent = $this->studentRepo->findByUserId((int) $userId);
            $studentPayload = [
                'institution_id' => $institutionId,
                'enrollment_date' => date('Y-m-d'),
                'class_id' => $classId,
                'gender' => trim((string) ($data['gender'] ?? '')) ?: null,
                'date_of_birth' => trim((string) ($data['date_of_birth'] ?? '')) ?: null,
                'parent_name' => trim((string) ($data['parent_name'] ?? '')) ?: null,
                'parent_phone' => trim((string) ($data['parent_phone'] ?? '')) ?: null,
                'parent_email' => trim((string) ($data['parent_email'] ?? '')) ?: null,
                'emergency_contact' => trim((string) ($data['emergency_contact'] ?? '')) ?: null,
                'status' => 'active',
            ];

            if ($existingStudent) {
                // assignRole() may auto-create a minimal student record; enrich it.
                $update = Database::getInstance()->getConnection()->prepare(
                    "UPDATE students SET
                        class_id = :class_id,
                        gender = :gender,
                        date_of_birth = :date_of_birth,
                        parent_name = :parent_name,
                        parent_phone = :parent_phone,
                        parent_email = :parent_email,
                        emergency_contact = :emergency_contact,
                        status = :status,
                        enrollment_date = COALESCE(enrollment_date, :enrollment_date)
                     WHERE user_id = :user_id"
                );
                $update->execute([
                    'class_id' => $studentPayload['class_id'],
                    'gender' => $studentPayload['gender'],
                    'date_of_birth' => $studentPayload['date_of_birth'],
                    'parent_name' => $studentPayload['parent_name'],
                    'parent_phone' => $studentPayload['parent_phone'],
                    'parent_email' => $studentPayload['parent_email'],
                    'emergency_contact' => $studentPayload['emergency_contact'],
                    'status' => $studentPayload['status'],
                    'enrollment_date' => $studentPayload['enrollment_date'],
                    'user_id' => (int) $userId,
                ]);
            } else {
                $studentIdNumber = $this->generateNextStudentIdNumber($institutionId, $institution);
                $studentPayload['student_id_number'] = $studentIdNumber;
                $studentId = $this->studentRepo->create((int) $userId, $studentPayload);
                if (!$studentId) {
                    Response::serverError('Failed to create student record');
                    return;
                }
            }
        }

        if ($role === 'parent') {
            $parentPayload = [
                'institution_id' => $institutionId,
                'occupation' => trim((string) ($data['occupation'] ?? '')) ?: null,
                'prefers_email_notifications' => !empty($data['prefers_email_notifications']) ? 1 : 0,
                'prefers_sms_notifications' => !empty($data['prefers_sms_notifications']) ? 1 : 0,
            ];
            $existingParent = $this->parentRepo->findByUserId((int) $userId);
            if ($existingParent) {
                // assignRole() may auto-create a minimal parent record; enrich it.
                $parentId = (int) $existingParent['parent_id'];
                $this->parentRepo->update($parentId, $parentPayload);
            } else {
                $parentPayload['user_id'] = (int) $userId;
                $parentId = $this->parentRepo->create($parentPayload);
            }
            if (!$parentId) {
                Response::serverError('Failed to create parent record');
                return;
            }

            $this->linkStudentsForParentRegistration((int) $parentId, $institutionId, $data);
        }

        $createdUser = $this->userRepo->findById($userId);
        if ($requireVerification && $verificationToken) {
            $frontendUrl = rtrim((string) ($_ENV['FRONTEND_URL'] ?? 'http://localhost:8080'), '/');
            $verifyUrl = $frontendUrl . '/auth/verify-email.html?token=' . urlencode($verificationToken);
            $name = trim(($createdUser['first_name'] ?? '') . ' ' . ($createdUser['last_name'] ?? ''));
            $this->emailService->send(
                (string) $createdUser['email'],
                'Verify your LMS email address',
                '<p>Hello ' . htmlspecialchars($name, ENT_QUOTES, 'UTF-8') . ',</p>'
                    . '<p>Verify your email address:</p>'
                    . '<p><a href="' . htmlspecialchars($verifyUrl, ENT_QUOTES, 'UTF-8') . '">Verify email</a></p>',
                $name,
                "Verify your email address: {$verifyUrl}"
            );
            Response::success([
                'message' => 'Registration received. Check your email to verify your account.',
                'requires_verification' => true,
            ], 201);
            return;
        }

        Response::success([
            'message' => 'Registration completed successfully.',
            'requires_verification' => false,
            'user' => $createdUser,
        ], 201);
    }

    private function generateNextStudentIdNumber(int $institutionId, array $institution): string
    {
        $prefix = StudentId::prefixFromInstitution(
            (string) ($institution['institution_name'] ?? $institution['name'] ?? ''),
            (string) ($institution['institution_code'] ?? '')
        );
        $year = (int) date('Y');
        $db = Database::getInstance()->getConnection();
        $like = $prefix . '-' . $year . '-%';
        $stmt = $db->prepare(
            "SELECT student_id_number FROM students
             WHERE institution_id = :institution_id
               AND student_id_number LIKE :like
             ORDER BY student_id DESC
             LIMIT 200"
        );
        $stmt->execute(['institution_id' => $institutionId, 'like' => $like]);
        $maxSeq = 0;
        foreach (($stmt->fetchAll(\PDO::FETCH_ASSOC) ?: []) as $row) {
            $seq = StudentId::parseSequence((string) ($row['student_id_number'] ?? ''), $prefix, $year);
            if ($seq > $maxSeq) $maxSeq = $seq;
        }
        $next = $maxSeq + 1;
        do {
            $candidate = StudentId::format($prefix, $year, $next);
            $next++;
        } while ($this->studentRepo->isStudentIdTaken($candidate, $institutionId) && $next < 100000);

        return $candidate;
    }

    private function linkStudentsForParentRegistration(int $parentId, int $institutionId, array $data): void
    {
        $links = [];
        if (!empty($data['linked_students']) && is_array($data['linked_students'])) {
            $links = $data['linked_students'];
        } else {
            $studentIdNumber = trim((string) ($data['student_id_number'] ?? $data['link_student_id_number'] ?? ''));
            $studentEmail = strtolower(trim((string) ($data['student_email'] ?? $data['link_student_email'] ?? '')));
            if ($studentIdNumber !== '' || $studentEmail !== '') {
                $links[] = [
                    'student_id_number' => $studentIdNumber,
                    'student_email' => $studentEmail,
                    'relationship_type' => $data['relationship_type']
                    ?? $data['relationship']
                    ?? 'Parent',
                    'is_primary_contact' => $data['is_primary_contact'] ?? 0,
                ];
            }
        }

        if (empty($links)) {
            return;
        }

        $db = Database::getInstance()->getConnection();
        $findStmt = $db->prepare(
            "SELECT s.student_id
             FROM students s
             INNER JOIN users u ON u.user_id = s.user_id
             WHERE s.institution_id = :institution_id
               AND s.student_id_number = :student_id_number
               AND LOWER(u.email) = :email
             LIMIT 1"
        );
        $checkStmt = $db->prepare(
            "SELECT parent_student_id FROM parent_students WHERE parent_id = :parent_id AND student_id = :student_id LIMIT 1"
        );
        $linkStmt = $db->prepare(
            "INSERT INTO parent_students (parent_id, student_id, relationship_type, is_primary_contact, can_pickup)
             VALUES (:parent_id, :student_id, :relationship_type, :is_primary_contact, 1)"
        );

        foreach ($links as $link) {
            if (!is_array($link)) continue;
            $studentIdNumber = trim((string) ($link['student_id_number'] ?? ''));
            $studentEmail = strtolower(trim((string) ($link['student_email'] ?? '')));
            if ($studentIdNumber === '' || $studentEmail === '') {
                continue; // require both for safe exact-match linking
            }
            $findStmt->execute([
                'institution_id' => $institutionId,
                'student_id_number' => $studentIdNumber,
                'email' => $studentEmail,
            ]);
            $student = $findStmt->fetch(\PDO::FETCH_ASSOC);
            if (!$student) {
                // Safe failure: do not reveal which field failed; just skip.
                continue;
            }
            $studentId = (int) $student['student_id'];
            $checkStmt->execute(['parent_id' => $parentId, 'student_id' => $studentId]);
            if ($checkStmt->fetch()) {
                continue;
            }
            $relationshipType = trim((string) ($link['relationship_type']
                ?? $link['relationship']
                ?? 'Parent'));            
            if ($relationshipType === '') {
                $relationshipType = 'Parent';
            }

            $linkStmt->execute([
                'parent_id' => $parentId,
                'student_id' => $studentId,
                'relationship_type' => $relationshipType,
                'is_primary_contact' => !empty($link['is_primary_contact']) ? 1 : 0,
            ]);
        }
    }

    public function login(): void
    {
        $rawInput = file_get_contents('php://input');
        $data = json_decode($rawInput, true);

        if (!is_array($data)) {
            $data = [];
        }

        $validator = new Validator($data);
        $validator->required(['login', 'password']);

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        // Login can be email or username
        $user = filter_var($data['login'], FILTER_VALIDATE_EMAIL)
            ? $this->userRepo->findByEmail($data['login'])
            : $this->userRepo->findByUsername($data['login']);

        if (!$user || !password_verify($data['password'], $user['password_hash'])) {
            // Log failed login attempt
            $this->loginActivityRepo->create([
                'user_id' => $user['user_id'] ?? null,
                'login_time' => date('Y-m-d H:i:s'),
                'ip_address' => $_SERVER['REMOTE_ADDR'] ?? null,
                'user_agent' => $_SERVER['HTTP_USER_AGENT'] ?? null,
                'is_successful' => 0,
                'failure_reason' => 'Invalid credentials'
            ]);
            Response::unauthorized('Invalid credentials');
            return;
        }

        if ($this->isInstitutionInactive($user)) {
            $this->refreshTokenRepo->revokeAllForUser((int) $user['user_id']);
            Response::unauthorized('Institution is inactive');
            return;
        }

        if (!$user['is_active']) {
            // Log failed login attempt (inactive account)
            $this->loginActivityRepo->create([
                'user_id' => $user['user_id'],
                'login_time' => date('Y-m-d H:i:s'),
                'ip_address' => $_SERVER['REMOTE_ADDR'] ?? null,
                'user_agent' => $_SERVER['HTTP_USER_AGENT'] ?? null,
                'is_successful' => 0,
                'failure_reason' => 'Account is inactive'
            ]);
            Response::forbidden('Account is inactive');
            return;
        }
        $globalSettings = $this->systemSettingsRepo->getSettings();
        $institutionSettings = !empty($user['institution_id'])
            ? ($this->institutionRepo->getSettings((int) $user['institution_id']) ?: [])
            : [];
        $verificationRequired = !empty($globalSettings['require_verification'])
            || !empty($institutionSettings['require_email_verification']);
        if ($verificationRequired
            && array_key_exists('is_email_verified', $user)
            && (int) $user['is_email_verified'] === 0) {
            Response::forbidden('Please verify your email address before signing in');
            return;
        }

        if ($this->mfaService->isEnabled((int) $user['user_id'])) {
            $challengeToken = $this->mfaService->createLoginChallenge((int) $user['user_id']);
            Response::success([
                'requires_mfa' => true,
                'challenge_token' => $challengeToken,
            ], 'Authenticator verification required');
            return;
        }

        $this->issueLoginSession($user);
    }

    public function completeMfaLogin(): void
    {
        $data = json_decode((string) file_get_contents('php://input'), true);
        if (!is_array($data)
            || !isset($data['challenge_token'], $data['code'])
            || !is_string($data['challenge_token'])
            || !is_string($data['code'])) {
            Response::validationError([
                'challenge_token' => 'A valid login challenge is required',
                'code' => 'An authenticator or recovery code is required',
            ]);
            return;
        }

        $userId = $this->mfaService->completeLoginChallenge(
            trim($data['challenge_token']),
            trim($data['code'])
        );
        if ($userId === null) {
            Response::unauthorized('Invalid or expired authenticator challenge or code');
            return;
        }

        $user = $this->userRepo->findById($userId);
        if (!$user || $this->isInstitutionInactive($user) || empty($user['is_active'])) {
            $this->refreshTokenRepo->revokeAllForUser($userId);
            Response::unauthorized('User or institution is inactive');
            return;
        }

        $globalSettings = $this->systemSettingsRepo->getSettings();
        $institutionSettings = !empty($user['institution_id'])
            ? ($this->institutionRepo->getSettings((int) $user['institution_id']) ?: [])
            : [];
        $verificationRequired = !empty($globalSettings['require_verification'])
            || !empty($institutionSettings['require_email_verification']);
        if ($verificationRequired
            && array_key_exists('is_email_verified', $user)
            && (int) $user['is_email_verified'] === 0) {
            Response::forbidden('Please verify your email address before signing in');
            return;
        }

        $this->issueLoginSession($user);
    }

    public function mfaStatus(array $user): void
    {
        Response::success($this->mfaService->status((int) $user['user_id']));
    }

    public function beginMfaSetup(array $user): void
    {
        $data = json_decode((string) file_get_contents('php://input'), true);
        $password = is_array($data) && isset($data['current_password']) && is_string($data['current_password'])
            ? $data['current_password']
            : '';
        $passwordHash = $this->userRepo->getPasswordHash((int) $user['user_id']);
        if ($password === '' || !$passwordHash || !password_verify($password, $passwordHash)) {
            Response::unauthorized('Current password is incorrect');
            return;
        }

        if ($this->mfaService->isEnabled((int) $user['user_id'])) {
            Response::badRequest('Two-factor authentication is already enabled');
            return;
        }

        $setup = $this->mfaService->beginSetup((int) $user['user_id']);
        Response::success($setup, 'Authenticator setup started');
    }

    public function confirmMfaSetup(array $user): void
    {
        $data = json_decode((string) file_get_contents('php://input'), true);
        $code = is_array($data) && isset($data['code']) && is_string($data['code'])
            ? trim($data['code'])
            : '';
        if ($code === '') {
            Response::validationError(['code' => 'An authenticator code is required']);
            return;
        }

        $result = $this->mfaService->confirmSetup((int) $user['user_id'], $code);
        if ($result === null) {
            Response::badRequest('Authenticator code is invalid or setup has expired');
            return;
        }
        Response::success($result, 'Two-factor authentication enabled');
    }

    public function regenerateMfaRecoveryCodes(array $user): void
    {
        $data = json_decode((string) file_get_contents('php://input'), true);
        $code = is_array($data) && isset($data['code']) && is_string($data['code'])
            ? trim($data['code'])
            : '';
        if ($code === '') {
            Response::validationError(['code' => 'An authenticator or recovery code is required']);
            return;
        }

        $codes = $this->mfaService->regenerateRecoveryCodes((int) $user['user_id'], $code);
        if ($codes === null) {
            Response::unauthorized('Authenticator or recovery code is invalid');
            return;
        }
        Response::success(['recovery_codes' => $codes], 'Recovery codes regenerated');
    }

    public function disableMfa(array $user): void
    {
        $data = json_decode((string) file_get_contents('php://input'), true);
        $password = is_array($data) && isset($data['current_password']) && is_string($data['current_password'])
            ? $data['current_password']
            : '';
        $code = is_array($data) && isset($data['code']) && is_string($data['code'])
            ? trim($data['code'])
            : '';
        $passwordHash = $this->userRepo->getPasswordHash((int) $user['user_id']);
        if ($password === '' || !$passwordHash || !password_verify($password, $passwordHash)) {
            Response::unauthorized('Current password is incorrect');
            return;
        }
        if ($code === '') {
            Response::validationError(['code' => 'An authenticator or recovery code is required']);
            return;
        }
        if (!$this->mfaService->disable((int) $user['user_id'], $code)) {
            Response::unauthorized('Authenticator or recovery code is invalid');
            return;
        }

        Response::success(['enabled' => false], 'Two-factor authentication disabled');
    }

    private function issueLoginSession(array $user): void
    {
        // Generate tokens. The access token carries the refresh session ID so
        // revoking a session invalidates its access token immediately.
        $refreshJti = JWTHandler::generateJti();
        $accessToken = $this->jwtHandler->generateAccessToken([
            'user_id' => $user['user_id'],
            'email' => $user['email'],
            'username' => $user['username'],
            'sid' => $refreshJti
        ]);
        $refreshToken = $this->jwtHandler->generateRefreshToken($user['user_id'], $refreshJti);

        $stored = $this->refreshTokenRepo->create(
            (int) $user['user_id'],
            $refreshToken,
            $refreshJti,
            time() + JWTHandler::getRefreshExpiry(),
            $_SERVER['HTTP_USER_AGENT'] ?? null,
            $_SERVER['REMOTE_ADDR'] ?? null
        );

        if (!$stored) {
            Response::serverError('Failed to create session');
            return;
        }

        // Log successful login activity
        $this->loginActivityRepo->create([
            'user_id' => $user['user_id'],
            'login_time' => date('Y-m-d H:i:s'),
            'ip_address' => $_SERVER['REMOTE_ADDR'] ?? null,
            'user_agent' => $_SERVER['HTTP_USER_AGENT'] ?? null,
            'is_successful' => 1,
            'failure_reason' => null
        ]);

        // Log login activity (legacy)
        $this->userRepo->logActivity($user['user_id'], 'login', [
            'ip' => $_SERVER['REMOTE_ADDR'] ?? ''
        ]);

        // Fetch complete user data with roles
        $completeUser = $this->userRepo->findById($user['user_id']);

        // Extract primary role (first role in array)
        $completeUser['role'] = !empty($completeUser['roles']) ? $completeUser['roles'][0] : null;

        Response::success([
            'user' => $completeUser,
            'access_token' => $accessToken,
            'refresh_token' => $refreshToken,
            'token_type' => 'Bearer'
        ]);
    }

    public function me(array $user): void
    {
        // If we have a user_id in the provided payload, fetch the complete
        // user record (which includes roles and permissions) for the client.
        if (isset($user['user_id'])) {
            $fullUser = $this->userRepo->findById((int) $user['user_id']);
            if ($fullUser) {
                Response::success($fullUser);
                return;
            }
        }

        // Fallback: return whatever was provided, but ensure sensitive fields
        // are not leaked.
        unset($user['password_hash']);
        Response::success($user);
    }

    public function logout(): void
    {
        $rawInput = file_get_contents('php://input');
        $data = json_decode($rawInput, true);

        if (!is_array($data)) {
            $data = [];
        }

        // Revoke the refresh token supplied by the client. The access token is
        // short-lived and is discarded by the frontend after this call.
        if (!empty($data['refresh_token']) && is_string($data['refresh_token'])) {
            $this->refreshTokenRepo->revokeByToken($data['refresh_token']);
        }

        // Best-effort: parse the Bearer token to log activity.
        // We do NOT require a valid (non-expired) token — the frontend may call
        // this with an already-expired token, and that is fine.
        $token = JWTHandler::getBearerToken();
        if ($token) {
            $payload = JWTHandler::validateToken($token);
            // validateToken returns null for expired tokens; skip logging in that case.
            if ($payload !== null) {
                $userId = isset($payload->data->user_id)
                    ? (int) $payload->data->user_id
                    : (isset($payload->user_id) ? (int) $payload->user_id : null);

                if ($userId) {
                    $this->loginActivityRepo->logLogout($userId);
                    $this->userRepo->logActivity($userId, 'logout', [
                        'ip' => $_SERVER['REMOTE_ADDR'] ?? ''
                    ]);
                }
            }
        }

        Response::success(['message' => 'Logged out successfully']);
    }

    public function refresh(): void
    {
        $rawInput = file_get_contents('php://input');
        $data = json_decode($rawInput, true);

        if (!is_array($data)) {
            $data = [];
        }

        if (!isset($data['refresh_token']) || !is_string($data['refresh_token']) || $data['refresh_token'] === '') {
            Response::error('Refresh token required', 400);
            return;
        }

        $refreshToken = $data['refresh_token'];
        $payload = $this->jwtHandler->validateRefreshToken($refreshToken);

        if (!$payload) {
            Response::unauthorized('Invalid refresh token');
            return;
        }

        $jti = (string) $payload->jti;
        $stored = $this->refreshTokenRepo->findByJti($jti);

        if (
            !$stored ||
            (int) $stored['user_id'] !== (int) $payload->user_id ||
            $stored['revoked_at'] !== null ||
            strtotime((string) $stored['expires_at']) <= time() ||
            !hash_equals((string) $stored['token_hash'], JWTHandler::hashToken($refreshToken))
        ) {
            Response::unauthorized('Invalid or expired refresh token');
            return;
        }

        $user = $this->userRepo->findById((int) $payload->user_id);

        if (!$user) {
            Response::unauthorized('User not found or inactive');
            return;
        }

        if ($this->isInstitutionInactive($user)) {
            $this->refreshTokenRepo->revokeAllForUser((int) $user['user_id']);
            Response::unauthorized('Institution is inactive');
            return;
        }

        if (!$user['is_active']) {
            Response::unauthorized('User not found or inactive');
            return;
        }

        $newJti = JWTHandler::generateJti();
        $newRefreshToken = $this->jwtHandler->generateRefreshToken((int) $user['user_id'], $newJti);

        $rotated = $this->refreshTokenRepo->rotate(
            (int) $stored['id'],
            $newRefreshToken,
            $newJti,
            time() + JWTHandler::getRefreshExpiry(),
            $_SERVER['HTTP_USER_AGENT'] ?? null,
            $_SERVER['REMOTE_ADDR'] ?? null
        );

        if (!$rotated) {
            Response::unauthorized('Refresh token has already been used');
            return;
        }

        $accessToken = $this->jwtHandler->generateAccessToken([
            'user_id' => $user['user_id'],
            'email' => $user['email'],
            'username' => $user['username'],
            'sid' => $newJti
        ]);

        Response::success([
            'access_token' => $accessToken,
            'refresh_token' => $newRefreshToken,
            'token_type' => 'Bearer'
        ]);
    }

    private function isInstitutionInactive(array $user): bool
    {
        $institutionId = (int) ($user['institution_id'] ?? 0);
        if ($institutionId <= 0) {
            return false;
        }

        $institution = $this->institutionRepo->findById($institutionId);
        if ($institution === null) {
            return false;
        }

        $isInactive = strtolower((string) ($institution['status'] ?? '')) === 'inactive';
        $hasExpired = SubscriptionDate::isExpired($institution['subscription_expires_at'] ?? null);
        return $isInactive || $hasExpired;
    }

    /**
     * Resolve the session ID (refresh JTI) embedded in the current Bearer token.
     */
    private function getCurrentSessionJti(): ?string
    {
        $token = JWTHandler::getBearerToken();
        if (!$token) {
            return null;
        }

        $payload = JWTHandler::validateToken($token);
        $sid = $payload->data->sid ?? null;

        return is_string($sid) && $sid !== '' ? $sid : null;
    }

    /**
     * Build a human-readable device label from the User-Agent header.
     */
    private function describeDevice(?string $userAgent): string
    {
        $ua = trim((string) $userAgent);
        if ($ua === '') {
            return 'Unknown device';
        }

        $browser = 'Browser';
        if (preg_match('/Edg\/([\d.]+)/i', $ua, $m)) {
            $browser = 'Edge ' . explode('.', $m[1])[0];
        } elseif (preg_match('/OPR\/([\d.]+)/i', $ua, $m)) {
            $browser = 'Opera ' . explode('.', $m[1])[0];
        } elseif (preg_match('/Chrome\/([\d.]+)/i', $ua, $m)) {
            $browser = 'Chrome ' . explode('.', $m[1])[0];
        } elseif (preg_match('/Firefox\/([\d.]+)/i', $ua, $m)) {
            $browser = 'Firefox ' . explode('.', $m[1])[0];
        } elseif (preg_match('/Version\/([\d.]+).*Safari/i', $ua, $m)) {
            $browser = 'Safari ' . explode('.', $m[1])[0];
        }

        $os = '';
        if (preg_match('/Windows NT [\d.]+/i', $ua)) {
            $os = 'Windows';
        } elseif (preg_match('/Android/i', $ua)) {
            $os = 'Android';
        } elseif (preg_match('/iPhone|iPad|iPod/i', $ua)) {
            $os = 'iOS';
        } elseif (preg_match('/Mac OS X/i', $ua)) {
            $os = 'macOS';
        } elseif (preg_match('/Linux/i', $ua)) {
            $os = 'Linux';
        }

        return trim($browser . ($os !== '' ? ' on ' . $os : ''));
    }

    /**
     * GET /api/auth/sessions
     */
    public function getSessions(array $user): void
    {
        $userId = (int) ($user['user_id'] ?? 0);
        if ($userId <= 0) {
            Response::unauthorized('Unable to resolve authenticated user');
            return;
        }

        $currentJti = $this->getCurrentSessionJti();
        $rows = $this->refreshTokenRepo->findActiveByUser($userId);
        $sessions = array_map(function (array $row) use ($currentJti): array {
            return [
                'id' => (int) $row['id'],
                'device_name' => $this->describeDevice($row['user_agent'] ?? null),
                'user_agent' => $row['user_agent'] ?? null,
                'ip_address' => $row['ip_address'] ?? null,
                'created_at' => $row['created_at'] ?? null,
                'expires_at' => $row['expires_at'] ?? null,
                'is_current' => $currentJti !== null && hash_equals($currentJti, (string) $row['jti']),
            ];
        }, $rows);

        Response::success(['sessions' => $sessions]);
    }

    /**
     * DELETE /api/auth/sessions/{id}
     */
    public function revokeSession(array $user, int $id): void
    {
        $userId = (int) ($user['user_id'] ?? 0);
        if ($userId <= 0) {
            Response::unauthorized('Unable to resolve authenticated user');
            return;
        }

        if ($id <= 0) {
            Response::badRequest('Invalid session identifier');
            return;
        }

        $currentJti = $this->getCurrentSessionJti();
        $sessions = $this->refreshTokenRepo->findActiveByUser($userId);
        $target = null;
        foreach ($sessions as $session) {
            if ((int) $session['id'] === $id) {
                $target = $session;
                break;
            }
        }

        if ($target === null) {
            Response::notFound('Active session not found');
            return;
        }

        if ($currentJti !== null && hash_equals($currentJti, (string) $target['jti'])) {
            Response::error('Use logout to end your current session', 400);
            return;
        }

        if (!$this->refreshTokenRepo->revokeByIdForUser($id, $userId)) {
            Response::serverError('Unable to revoke session');
            return;
        }

        Response::success(['revoked' => 1], 'Session revoked');
    }

    /**
     * POST /api/auth/sessions/revoke-others
     */
    public function revokeOtherSessions(array $user): void
    {
        $userId = (int) ($user['user_id'] ?? 0);
        if ($userId <= 0) {
            Response::unauthorized('Unable to resolve authenticated user');
            return;
        }

        $currentJti = $this->getCurrentSessionJti();
        if ($currentJti === null) {
            Response::unauthorized('Unable to determine current session');
            return;
        }

        $active = $this->refreshTokenRepo->findActiveByUser($userId);
        $others = array_filter($active, function (array $session) use ($currentJti): bool {
            return !hash_equals($currentJti, (string) $session['jti']);
        });

        if (!$this->refreshTokenRepo->revokeOthersForUser($userId, $currentJti)) {
            Response::serverError('Unable to revoke other sessions');
            return;
        }

        Response::success(['revoked' => count($others)], 'All other sessions signed out');
    }

    public function verifyEmail(): void
    {
        $data = json_decode(file_get_contents('php://input'), true);
        $token = is_array($data) ? trim((string) ($data['token'] ?? $_GET['token'] ?? '')) : trim((string) ($_GET['token'] ?? ''));
        if ($token === '') {
            Response::badRequest('Verification token is required');
            return;
        }

        try {
            $pdo = Database::getInstance()->getConnection();
            $stmt = $pdo->prepare(
                'SELECT user_id, institution_id, email, first_name, last_name,
                        email_verification_expires_at
                 FROM users
                 WHERE email_verification_token_hash = :token_hash
                 LIMIT 1'
            );
            $stmt->execute(['token_hash' => hash('sha256', $token)]);
            $user = $stmt->fetch(\PDO::FETCH_ASSOC);
            if (!$user) {
                Response::badRequest('Invalid or expired verification link');
                return;
            }
            if (!$user['email_verification_expires_at']
                || strtotime((string) $user['email_verification_expires_at']) <= time()) {
                Response::badRequest('Invalid or expired verification link');
                return;
            }

            $update = $pdo->prepare(
                'UPDATE users
                 SET is_email_verified = 1,
                     email_verification_token_hash = NULL,
                     email_verification_expires_at = NULL
                 WHERE user_id = :user_id'
            );
            $update->execute(['user_id' => (int) $user['user_id']]);
            Response::success(['message' => 'Email address verified successfully']);
        } catch (\Throwable $e) {
            error_log('Email verification failed: ' . $e->getMessage());
            Response::serverError('Unable to verify email address');
        }
    }

    public function resendEmailVerification(): void
    {
        $data = json_decode(file_get_contents('php://input'), true);
        $email = is_array($data) ? strtolower(trim((string) ($data['email'] ?? ''))) : '';
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
            Response::validationError(['email' => 'Valid email address is required']);
            return;
        }

        $user = $this->userRepo->findByEmail($email);
        if (!$user) {
            Response::success(['message' => 'If the account exists, a verification email was sent']);
            return;
        }
        if (!empty($user['is_email_verified'])) {
            Response::success(['message' => 'Email address is already verified']);
            return;
        }

        $token = bin2hex(random_bytes(32));
        try {
            $pdo = Database::getInstance()->getConnection();
            $update = $pdo->prepare(
                'UPDATE users
                 SET email_verification_token_hash = :token_hash,
                     email_verification_expires_at = :expires_at
                 WHERE user_id = :user_id'
            );
            $update->execute([
                'token_hash' => hash('sha256', $token),
                'expires_at' => date('Y-m-d H:i:s', time() + 86400),
                'user_id' => (int) $user['user_id'],
            ]);
        } catch (\Throwable $e) {
            error_log('Resend email verification failed: ' . $e->getMessage());
            Response::serverError('Unable to send verification email');
            return;
        }

        $frontendUrl = rtrim((string) ($_ENV['FRONTEND_URL'] ?? 'http://localhost:8080'), '/');
        $verifyUrl = $frontendUrl . '/auth/verify-email.html?token=' . urlencode($token);
        $name = trim(($user['first_name'] ?? '') . ' ' . ($user['last_name'] ?? ''));
        $this->emailService->send(
            $email,
            'Verify your LMS email address',
            '<p>Hello ' . htmlspecialchars($name, ENT_QUOTES, 'UTF-8') . ',</p>'
                . '<p>Verify your email address:</p>'
                . '<p><a href="' . htmlspecialchars($verifyUrl, ENT_QUOTES, 'UTF-8') . '">Verify email</a></p>',
            $name,
            "Verify your email address: {$verifyUrl}"
        );
        Response::success(['message' => 'If the account exists, a verification email was sent']);
    }

    public function forgotPassword(): void
    {
        $rawInput = file_get_contents('php://input');
        $data = json_decode($rawInput, true);

        if (!is_array($data)) {
            $data = [];
        }

        $validator = new Validator($data);
        $validator->required(['email'])->email('email');

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        $user = $this->userRepo->findByEmail($data['email']);

        // If user exists and is active, create reset token
        if ($user && $user['is_active']) {
            $token = $this->userRepo->createPasswordResetToken($user['user_id'], 60); // 60 minutes expiry

            if ($token) {
                // Send password reset email
                $userName = trim(($user['first_name'] ?? '') . ' ' . ($user['last_name'] ?? '')) ?: $user['username'];
                $emailSent = $this->emailService->sendPasswordResetEmail(
                    $user['email'],
                    $userName,
                    $token
                );

                // Log the password reset request
                $this->userRepo->logActivity($user['user_id'], 'password_reset_requested', [
                    'ip' => $_SERVER['REMOTE_ADDR'] ?? '',
                    'email' => $data['email'],
                    'email_sent' => $emailSent
                ]);

                // In development, return the token for testing (remove in production)
                if ($_ENV['APP_DEBUG'] === 'true' && !$emailSent) {
                    Response::success([
                        'message' => 'Email service not configured. Password reset token:',
                        'token' => $token,
                        'expires_in' => '60 minutes',
                        'reset_url' => ($_ENV['APP_URL'] ?? 'http://localhost:8080') . '/auth/reset-password.html?token=' . $token
                    ]);
                    return;
                }
            }
        }

        // Always return success for security (don't reveal if email exists)
        Response::success([
            'message' => 'If your email exists in our system, you will receive a password reset link shortly. '
                . 'If you do not see it within a few minutes, check your spam or junk folder.'
        ]);
    }

    public function resetPassword(): void
    {
        $rawInput = file_get_contents('php://input');
        $data = json_decode($rawInput, true);

        if (!is_array($data)) {
            $data = [];
        }

        $validator = new Validator($data);
        $validator->required(['token', 'password'])->min('password', 8);

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        // Validate the token
        $tokenData = $this->userRepo->validatePasswordResetToken($data['token']);

        if (!$tokenData) {
            Response::error('Invalid or expired reset token', 400);
            return;
        }

        $isInvitation = ($tokenData['token_type'] ?? 'password_reset') === 'account_invitation';
        $passwordUpdated = $isInvitation
            ? $this->userRepo->completeAccountInvitation(
                (int) $tokenData['user_id'],
                (string) $data['password'],
                (string) $data['token']
            )
            : $this->userRepo->updatePassword((int) $tokenData['user_id'], (string) $data['password']);

        if ($passwordUpdated) {
            if (!$isInvitation) {
                $this->userRepo->markTokenAsUsed($data['token']);
            }

            // Invalidate every existing refresh token for this account.
            $this->refreshTokenRepo->revokeAllForUser((int) $tokenData['user_id']);

            $this->userRepo->logActivity($tokenData['user_id'], $isInvitation ? 'account_invitation_accepted' : 'password_reset_completed', [
                'ip' => $_SERVER['REMOTE_ADDR'] ?? ''
            ]);

            $userName = trim(((string) ($tokenData['first_name'] ?? '')) . ' ' . ((string) ($tokenData['last_name'] ?? '')));
            if ($userName === '') {
                $userName = (string) ($tokenData['username'] ?? 'User');
            }

            $this->emailService->sendPasswordChangedConfirmationEmail(
                (string) $tokenData['email'],
                $userName
            );

            $message = $isInvitation
                ? 'Invitation accepted. Your account is active and you can now log in.'
                : 'Password reset successful. You can now login with your new password';
            Response::success(['message' => $message]);
        } else {
            Response::serverError('Failed to reset password');
        }
    }

    public function changePassword(array $user): void
    {
        $rawInput = file_get_contents('php://input');
        $data = json_decode($rawInput, true);

        if (!is_array($data)) {
            $data = [];
        }

        $validator = new Validator($data);
        $validator->required(['current_password', 'new_password'])->min('new_password', 8);

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        $passwordHash = $this->userRepo->getPasswordHash($user['user_id']);

        if (!$passwordHash || !password_verify($data['current_password'], $passwordHash)) {
            Response::error('Current password is incorrect', 400);
            return;
        }

        if ($this->userRepo->updatePassword($user['user_id'], $data['new_password'])) {
            // A password change must invalidate sessions on other devices while
            // keeping the current device signed in when its sid can be resolved.
            $currentJti = $this->getCurrentSessionJti();
            if ($currentJti !== null) {
                $this->refreshTokenRepo->revokeOthersForUser((int) $user['user_id'], $currentJti);
            } else {
                $this->refreshTokenRepo->revokeAllForUser((int) $user['user_id']);
            }

            $userName = trim(((string) ($user['first_name'] ?? '')) . ' ' . ((string) ($user['last_name'] ?? '')));
            if ($userName === '') {
                $userName = (string) ($user['username'] ?? 'User');
            }

            $email = trim((string) ($user['email'] ?? ''));
            if ($email !== '' && filter_var($email, FILTER_VALIDATE_EMAIL)) {
                $this->emailService->sendPasswordChangedConfirmationEmail($email, $userName);
            }

            Response::success(['message' => 'Password changed successfully']);
        } else {
            Response::serverError('Failed to change password');
        }
    }
}