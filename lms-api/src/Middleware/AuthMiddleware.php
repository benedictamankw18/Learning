<?php

namespace App\Middleware;

use App\Utils\JWTHandler;
use App\Utils\Response;
use App\Utils\SubscriptionDate;
use App\Config\Database;
use App\Repositories\RefreshTokenRepository;
use PDO;

class AuthMiddleware
{
    private JWTHandler $jwtHandler;
    private PDO $db;
    private RefreshTokenRepository $refreshTokenRepo;

    public function __construct()
    {
        $this->jwtHandler = new JWTHandler();
        $this->db = Database::getInstance()->getConnection();
        $this->refreshTokenRepo = new RefreshTokenRepository();
    }

    public function handle(): ?array
    {
        $token = $this->jwtHandler->getBearerToken();

        if (!$token) {
            Response::unauthorized('Missing authentication token');
            return null;
        }

        $payload = $this->jwtHandler->validateToken($token);

        if (!$payload) {
            Response::unauthorized('Invalid or expired token');
            return null;
        }

        // Extract user ID from payload data
        $userId = $payload->data->user_id ?? null;

        if (!$userId) {
            Response::unauthorized('Invalid token payload');
            return null;
        }

        // Load user from database
        $user = $this->loadUser($userId);

        if (!$user) {
            Response::unauthorized('User not found');
            return null;
        }

        $institutionInactive = strtolower((string) ($user['institution_status'] ?? '')) === 'inactive';
        $subscriptionExpired = SubscriptionDate::isExpired($user['institution_subscription_expires_at'] ?? null);
        if (!empty($user['institution_id']) && ($institutionInactive || $subscriptionExpired)) {
            $this->refreshTokenRepo->revokeAllForUser((int) $userId);
            Response::unauthorized('Institution is inactive');
            return null;
        }

        if (!$user['is_active']) {
            Response::forbidden('Account is inactive');
            return null;
        }

        // Access tokens carry the refresh session ID (sid). If that session was
        // revoked (e.g. "Sign Out All Other Sessions" or a password reset), the
        // access token must stop working immediately rather than until expiry.
        // Tokens issued before sid was introduced remain valid for compatibility.
        $sid = $payload->data->sid ?? null;
        if (is_string($sid) && $sid !== ''
            && !$this->refreshTokenRepo->isSessionActive((int) $userId, $sid)) {
            Response::unauthorized('Session has been revoked');
            return null;
        }

        // Log user activity
        $this->logActivity($user['user_id']);

        return $user;
    }

    private function loadUser(int $userId): ?array
    {
        try {
            $stmt = $this->db->prepare("
                SELECT 
                    u.user_id,
                    u.institution_id,
                    u.username,
                    u.email,
                    u.first_name,
                    u.last_name,
                    t.teacher_id,
                    s.student_id,
                    s.class_id,
                    c.class_name,
                    c.class_code,
                    u.is_active,
                    u.is_super_admin,
                    i.status AS institution_status,
                    i.subscription_expires_at AS institution_subscription_expires_at,
                    u.created_at,
                    GROUP_CONCAT(DISTINCT r.role_name) as roles,
                    GROUP_CONCAT(DISTINCT p.permission_name) as permissions
                FROM users u
                LEFT JOIN institutions i ON i.institution_id = u.institution_id
                LEFT JOIN teachers t ON u.user_id = t.user_id
                LEFT JOIN students s ON u.user_id = s.user_id
                LEFT JOIN classes c ON s.class_id = c.class_id
                LEFT JOIN user_roles ur ON u.user_id = ur.user_id
                LEFT JOIN roles r ON ur.role_id = r.role_id
                LEFT JOIN role_permissions rp ON r.role_id = rp.role_id
                LEFT JOIN permissions p ON rp.permission_id = p.permission_id
                WHERE u.user_id = :user_id
                GROUP BY u.user_id
            ");

            $stmt->execute(['user_id' => $userId]);
            $user = $stmt->fetch(PDO::FETCH_ASSOC);

            if ($user) {
                $user['roles'] = $user['roles'] ? explode(',', $user['roles']) : [];
                $user['permissions'] = $user['permissions'] ? explode(',', $user['permissions']) : [];

                // Add 'role' key for backwards compatibility
                // Priority: super_admin > first role in array
                if ($user['is_super_admin']) {
                    $user['role'] = 'super_admin';
                } elseif (!empty($user['roles'])) {
                    $user['role'] = $user['roles'][0];
                } else {
                    $user['role'] = 'user';
                }
            }

            return $user ?: null;

        } catch (\PDOException $e) {
            error_log("Auth Error: " . $e->getMessage());
            return null;
        }
    }

    private function logActivity(int $userId): void
    {
        $method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? ''));

        // Read-only requests are frequent and were producing one audit row per
        // API call. Keep the audit trail focused on state-changing requests.
        if (in_array($method, ['GET', 'HEAD', 'OPTIONS'], true)) {
            return;
        }

        try {
            $stmt = $this->db->prepare("
                INSERT INTO user_activity (user_id, activity_type, activity_details, ip_address)
                VALUES (:user_id, 'api_access', :details, :ip)
            ");

            $stmt->execute([
                'user_id' => $userId,
                'details' => json_encode([
                    'endpoint' => $_SERVER['REQUEST_URI'] ?? '',
                    'method' => $_SERVER['REQUEST_METHOD'] ?? ''
                ]),
                'ip' => $_SERVER['REMOTE_ADDR'] ?? ''
            ]);
        } catch (\PDOException $e) {
            error_log("Activity Log Error: " . $e->getMessage());
        }
    }
}