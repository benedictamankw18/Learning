<?php

namespace App\Controllers;

use App\Repositories\SubscriptionRepository;
use App\Utils\Response;
use App\Utils\SubscriptionDate;
use App\Security\AccessControl;

class SubscriptionController
{
    private $subscriptionRepository;

    public function __construct()
    {
        $this->subscriptionRepository = new SubscriptionRepository();
    }

    /**
     * Get all subscriptions
     * GET /subscriptions?institution_id=1&status=active
     */
    public function index(array $user): void
    {
        if (!\App\Security\AccessControl::isSuperAdmin($user)) {
            \App\Utils\Response::forbidden('Super admin access required');
            return;
        }

        try {
            $institutionId = isset($_GET['institution_id']) && is_scalar($_GET['institution_id']) && ctype_digit((string) $_GET['institution_id'])
                ? (int) $_GET['institution_id']
                : null;
            $status = isset($_GET['status']) && is_string($_GET['status']) ? trim($_GET['status']) : null;
            $page = isset($_GET['page']) && is_scalar($_GET['page']) && ctype_digit((string) $_GET['page']) ? max(1, (int) $_GET['page']) : 1;
            $limit = isset($_GET['limit']) && is_scalar($_GET['limit']) && ctype_digit((string) $_GET['limit'])
                ? min(100, max(1, (int) $_GET['limit']))
                : 25;
            $search = isset($_GET['search']) && is_scalar($_GET['search']) ? trim((string) $_GET['search']) : '';
            $offset = ($page - 1) * $limit;

            $filters = [];
            if ($institutionId !== null)
                $filters['institution_id'] = $institutionId;
            if ($status !== null && $status !== '')
            {
                if (!in_array($status, ['active', 'expiring_soon', 'expired', 'inactive', 'suspended'], true)) {
                    Response::validationError(['status' => 'Unsupported subscription status filter']);
                    return;
                }
                $filters['status'] = $status;
            }
            if ($search !== '')
                $filters['search'] = $search;

            $subscriptions = $this->subscriptionRepository->getAll($filters, $limit, $offset);
            $total = $this->subscriptionRepository->count($filters);

            Response::success([
                'subscriptions' => $subscriptions,
                'pagination' => [
                    'total' => $total,
                    'page' => (int) $page,
                    'limit' => (int) $limit,
                    'pages' => ceil($total / $limit)
                ]
            ]);
        } catch (\Exception $e) {
            Response::serverError('Failed to fetch subscriptions: ' . $e->getMessage());
        }
    }

    /**
     * Get single subscription
     * GET /subscriptions/{id}
     */
    public function show(array $user, int $id): void
    {
        if (!\App\Security\AccessControl::isSuperAdmin($user)) {
            \App\Utils\Response::forbidden('Super admin access required');
            return;
        }

        try {
            $subscription = $this->subscriptionRepository->findById($id);

            if (!$subscription) {
                Response::notFound('Subscription not found');
                return;
            }

            Response::success($subscription);
        } catch (\Exception $e) {
            Response::serverError('Failed to fetch subscription: ' . $e->getMessage());
        }
    }

    /**
     * Create new subscription
     * POST /subscriptions
     */
    public function create(array $user): void
    {
        if (!\App\Security\AccessControl::isSuperAdmin($user)) {
            \App\Utils\Response::forbidden('Super admin access required');
            return;
        }

        try {
            $data = self::decodeRequestData((string) file_get_contents('php://input'));
            if (!is_array($data)) {
                Response::badRequest('Invalid JSON payload');
                return;
            }
            foreach (['institution_code', 'institution_name', 'institution_type', 'subscription_plan', 'email', 'phone', 'country'] as $field) {
                if (isset($data[$field]) && is_string($data[$field])) {
                    $data[$field] = trim($data[$field]);
                }
            }

            $required = ['institution_code', 'institution_name', 'subscription_plan', 'subscription_expires_at'];
            $errors = [];
            foreach ($required as $field) {
                if (!isset($data[$field]) || !is_string($data[$field]) || trim($data[$field]) === '') {
                    $errors[$field] = ucfirst(str_replace('_', ' ', $field)) . ' is required';
                }
            }

            foreach (['institution_code' => 20, 'institution_name' => 200, 'institution_type' => 50, 'subscription_plan' => 50] as $field => $maxLength) {
                if (isset($data[$field]) && (!is_string($data[$field]) || mb_strlen(trim($data[$field])) > $maxLength)) {
                    $errors[$field] = ucfirst(str_replace('_', ' ', $field)) . " must be at most {$maxLength} characters";
                }
            }
            if (isset($data['email']) && $data['email'] !== '' && (!is_string($data['email']) || !filter_var($data['email'], FILTER_VALIDATE_EMAIL))) {
                $errors['email'] = 'Email must be valid';
            }
            foreach (['email' => 100, 'phone' => 20, 'country' => 100] as $field => $maxLength) {
                if (isset($data[$field]) && (!is_string($data[$field]) || mb_strlen(trim($data[$field])) > $maxLength)) {
                    $errors[$field] = ucfirst($field) . " must be at most {$maxLength} characters";
                }
            }
            if (isset($data['subscription_expires_at']) && !self::isValidDate($data['subscription_expires_at'])) {
                $errors['subscription_expires_at'] = 'Expiration date must be a valid YYYY-MM-DD date';
            } elseif (isset($data['subscription_expires_at']) && SubscriptionDate::isExpired($data['subscription_expires_at'])) {
                $errors['subscription_expires_at'] = 'Expiration date must be in the future';
            }
            if (isset($data['subscription_plan']) && !$this->isKnownPlan($data['subscription_plan'])) {
                $errors['subscription_plan'] = 'Choose an available subscription plan';
            }
            if (isset($data['status']) && !in_array($data['status'], ['active', 'inactive', 'suspended'], true)) {
                $errors['status'] = 'Status must be active, inactive, or suspended';
            }
            foreach (['max_students', 'max_teachers'] as $field) {
                if (isset($data[$field]) && ((!is_int($data[$field]) && !is_string($data[$field]))
                    || filter_var($data[$field], FILTER_VALIDATE_INT) === false || (int) $data[$field] < 0)) {
                    $errors[$field] = 'Value must be a non-negative integer';
                }
            }
            if (isset($data['institution_code']) && is_string($data['institution_code']) && $data['institution_code'] !== ''
                && $this->subscriptionRepository->institutionCodeExists($data['institution_code'])) {
                $errors['institution_code'] = 'Institution code already exists';
            }

            if (!empty($errors)) {
                Response::validationError($errors);
                return;
            }

            $subscriptionId = $this->subscriptionRepository->create($data);

            Response::success(['id' => $subscriptionId], 'Subscription created successfully', 201);
        } catch (\Exception $e) {
            Response::serverError('Failed to create subscription: ' . $e->getMessage());
        }
    }

    /**
     * Update subscription
     * PUT /subscriptions/{id}
     */
    public function update(array $user, int $id): void
    {
        if (!\App\Security\AccessControl::isSuperAdmin($user)) {
            \App\Utils\Response::forbidden('Super admin access required');
            return;
        }

        try {
            $data = self::decodeRequestData((string) file_get_contents('php://input'));
            if (!is_array($data)) {
                Response::badRequest('Invalid JSON payload');
                return;
            }

            $subscription = $this->subscriptionRepository->findById($id);
            if (!$subscription) {
                Response::notFound('Subscription not found');
                return;
            }

            $allowed = ['subscription_plan', 'subscription_expires_at', 'max_students', 'max_teachers', 'status'];
            $data = array_intersect_key($data, array_flip($allowed));
            $errors = [];
            if (!$data) {
                Response::validationError(['body' => 'At least one supported subscription field is required']);
                return;
            }
            if (isset($data['subscription_plan'])) {
                if (!is_string($data['subscription_plan']) || !$this->isKnownPlan($data['subscription_plan'])) {
                    $errors['subscription_plan'] = 'Choose an available subscription plan';
                }
            }
            if (isset($data['subscription_expires_at']) && !self::isValidDate($data['subscription_expires_at'])) {
                $errors['subscription_expires_at'] = 'Expiration date must be a valid YYYY-MM-DD date';
            }
            if (isset($data['status']) && !in_array($data['status'], ['active', 'inactive', 'suspended'], true)) {
                $errors['status'] = 'Status must be active, inactive, or suspended';
            }
            foreach (['max_students', 'max_teachers'] as $field) {
                if (isset($data[$field]) && ((!is_int($data[$field]) && !is_string($data[$field]))
                    || filter_var($data[$field], FILTER_VALIDATE_INT) === false || (int) $data[$field] < 0)) {
                    $errors[$field] = 'Value must be a non-negative integer';
                }
            }
            $effectiveExpiry = $data['subscription_expires_at'] ?? $subscription['subscription_expires_at'];
            $effectiveStatus = $data['status'] ?? $subscription['status'];
            if ($effectiveStatus === 'active' && (!self::isValidDate($effectiveExpiry) || SubscriptionDate::isExpired($effectiveExpiry))) {
                $errors['status'] = 'An institution can only be active with a valid, future expiration date';
            }
            if ($errors) {
                Response::validationError($errors);
                return;
            }

            if (!$this->subscriptionRepository->update($id, $data)) {
                Response::serverError('Failed to update subscription');
                return;
            }

            Response::success(null, 'Subscription updated successfully');
        } catch (\Exception $e) {
            Response::serverError('Failed to update subscription: ' . $e->getMessage());
        }
    }

    /**
     * Cancel subscription
     * DELETE /subscriptions/{id}
     */
    public function cancel(array $user, int $id): void
    {
        if (!\App\Security\AccessControl::isSuperAdmin($user)) {
            \App\Utils\Response::forbidden('Super admin access required');
            return;
        }

        try {
            $subscription = $this->subscriptionRepository->findById($id);
            if (!$subscription) {
                Response::notFound('Subscription not found');
                return;
            }

            if (!$this->subscriptionRepository->update($id, ['status' => 'inactive'])) {
                Response::serverError('Failed to cancel subscription');
                return;
            }

            Response::success(['status' => 'inactive'], 'Subscription cancelled successfully');
        } catch (\Exception $e) {
            Response::serverError('Failed to cancel subscription: ' . $e->getMessage());
        }
    }

    /**
     * Renew subscription
     * POST /subscriptions/{id}/renew
     */
    public function renew(array $user, int $id): void
    {
        if (!\App\Security\AccessControl::isSuperAdmin($user)) {
            \App\Utils\Response::forbidden('Super admin access required');
            return;
        }

        try {
            $data = self::decodeRequestData((string) file_get_contents('php://input'));
            if (!is_array($data)) {
                Response::badRequest('Invalid JSON payload');
                return;
            }

            $subscription = $this->subscriptionRepository->findById($id);
            if (!$subscription) {
                Response::notFound('Subscription not found');
                return;
            }

            $newEndDate = $data['end_date'] ?? null;
            if (!self::isValidDate($newEndDate) || SubscriptionDate::isExpired($newEndDate)) {
                Response::validationError(['end_date' => 'Provide a valid YYYY-MM-DD renewal date in the future']);
                return;
            }

            if (!$this->subscriptionRepository->update($id, [
                'subscription_expires_at' => $newEndDate,
                'status' => 'active'
            ])) {
                Response::serverError('Failed to renew subscription');
                return;
            }

            Response::success(null, 'Subscription renewed successfully');
        } catch (\Exception $e) {
            Response::serverError('Failed to renew subscription: ' . $e->getMessage());
        }
    }

    /**
     * Get subscription plans
     * GET /subscriptions/plans
     */
    public function getPlans(array $user): void
    {
        if (!\App\Security\AccessControl::isSuperAdmin($user)) {
            \App\Utils\Response::forbidden('Super admin access required');
            return;
        }

        try {
            $plans = $this->subscriptionRepository->getPlans();

            Response::success($plans);
        } catch (\Exception $e) {
            Response::serverError('Failed to fetch subscription plans: ' . $e->getMessage());
        }

    }

    public static function decodeRequestData(string $body): ?array
    {
        $data = json_decode($body, true);
        return is_array($data) ? $data : null;
    }

    public static function isValidDate($value): bool
    {
        if (!is_string($value) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $value)) {
            return false;
        }
        $date = \DateTimeImmutable::createFromFormat('!Y-m-d', $value);
        return $date !== false && $date->format('Y-m-d') === $value;
    }

    private function isKnownPlan($plan): bool
    {
        if (!is_string($plan) || trim($plan) === '') {
            return false;
        }
        foreach ($this->subscriptionRepository->getPlans() as $availablePlan) {
            if (strcasecmp(trim($availablePlan['name'] ?? ''), trim($plan)) === 0) {
                return true;
            }
        }
        return false;
    }

    /**
     * Get institution's active subscription
     * GET /subscriptions/institution/{institutionId}/active
     */
    public function getActiveSubscription(array $user, int $institutionId): void
    {
        if (!\App\Security\AccessControl::isSuperAdmin($user)) {
            \App\Utils\Response::forbidden('Super admin access required');
            return;
        }

        try {
            $subscription = $this->subscriptionRepository->getActiveByInstitution($institutionId);

            if (!$subscription) {
                Response::notFound('No active subscription found');
                return;
            }

            Response::success($subscription);
        } catch (\Exception $e) {
            Response::serverError('Failed to fetch subscription: ' . $e->getMessage());
        }
    }

    /**
     * Get subscription statistics
     * GET /subscriptions/stats
     */
    public function getStatistics(array $user): void
    {
        if (!\App\Security\AccessControl::isSuperAdmin($user)) {
            \App\Utils\Response::forbidden('Super admin access required');
            return;
        }

        try {
            $stats = $this->subscriptionRepository->getStatistics();

            Response::success($stats);
        } catch (\Exception $e) {
            Response::serverError('Failed to fetch statistics: ' . $e->getMessage());
        }
    }

    /**
     * Check subscription status
     * GET /subscriptions/check/{institutionId}
     */
    public function checkStatus(array $user, int $institutionId): void
    {
        if (!\App\Security\AccessControl::isSuperAdmin($user)) {
            \App\Utils\Response::forbidden('Super admin access required');
            return;
        }

        try {
            $status = $this->subscriptionRepository->checkStatus($institutionId);

            Response::success($status);
        } catch (\Exception $e) {
            Response::serverError('Failed to check subscription status: ' . $e->getMessage());
        }
    }
}
