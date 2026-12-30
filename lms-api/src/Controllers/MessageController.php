<?php

namespace App\Controllers;

use App\Repositories\MessageRepository;
use App\Repositories\InstitutionRepository;
use App\Repositories\NotificationRepository;
use App\Utils\Response;
use App\Utils\Validator;
use App\Utils\UuidHelper;

class MessageController
{
    private $repo;
    private InstitutionRepository $institutionRepo;
    private NotificationRepository $notificationRepo;

    public function __construct()
    {
        $this->repo = new MessageRepository();
        $this->institutionRepo = new InstitutionRepository();
        $this->notificationRepo = new NotificationRepository();
    }

    private function ensureMessagingEnabled(array $user): bool
    {
        $institutionId = isset($user['institution_id']) ? (int)$user['institution_id'] : 0;
        if ($institutionId <= 0) return true;
        $settings = $this->institutionRepo->getSettings($institutionId);
        if (!empty($settings['messages_locked'])) {
            Response::error('Messaging is locked by your institution administrator.', 403);
            return false;
        }
        return true;
    }

    /**
     * Get inbox messages
     * GET /messages/inbox
     */
    public function getInbox(array $user): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $page = isset($_GET['page']) ? (int) $_GET['page'] : 1;
        $limit = isset($_GET['limit']) ? (int) $_GET['limit'] : 20;

        $messages = $this->repo->getInbox($user['user_id'], $page, $limit);
        $total = $this->repo->countInbox($user['user_id']);

        Response::success([
            'data' => $messages,
            'pagination' => [
                'current_page' => $page,
                'per_page' => $limit,
                'total' => $total,
                'total_pages' => ceil($total / $limit)
            ]
        ]);
    }

    /**
     * Get sent messages
     * GET /messages/sent
     */
    public function getSent(array $user): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $page = isset($_GET['page']) ? (int) $_GET['page'] : 1;
        $limit = isset($_GET['limit']) ? (int) $_GET['limit'] : 20;

        $messages = $this->repo->getSent($user['user_id'], $page, $limit);
        $total = $this->repo->countSent($user['user_id']);

        Response::success([
            'data' => $messages,
            'pagination' => [
                'current_page' => $page,
                'per_page' => $limit,
                'total' => $total,
                'total_pages' => ceil($total / $limit)
            ]
        ]);
    }

    /**
     * Get single message
     * GET /messages/{uuid}
     */
    public function show(array $user, string $uuid): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $sanitizedUuid = UuidHelper::sanitize($uuid);
        if (!$sanitizedUuid) {
            Response::badRequest('Invalid UUID format');
            return;
        }

        $message = $this->repo->findByUuid($sanitizedUuid);

        if (!$message) {
            Response::notFound('Message not found');
            return;
        }

        $messageId = $message['message_id'];

        // Authorization: user must be sender or receiver
        if ($message['sender_id'] != $user['user_id'] && $message['receiver_id'] != $user['user_id']) {
            Response::forbidden('You do not have access to this message');
            return;
        }

        // Mark as read if user is receiver and message is unread
        if ($message['receiver_id'] == $user['user_id'] && !$message['is_read']) {
            $this->repo->markAsRead($messageId);
            $message['is_read'] = 1;
            $message['read_at'] = date('Y-m-d H:i:s');
        }

        Response::success(['data' => $message]);
    }

    /**
     * Send message
     * POST /messages
     */
    public function send(array $user): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $data = json_decode(file_get_contents('php://input'), true);

        $validator = new Validator($data);
        $validator->required(['receiver_id', 'message_text'])
            ->numeric('receiver_id')
            ->numeric('course_id')
            ->numeric('parent_message_id')
            ->max('subject', 200);

        if ($validator->fails()) {
            Response::validationError($validator->getErrors());
            return;
        }

        $data['sender_id'] = $user['user_id'];

        $messageId = $this->repo->send($data);

        if ($messageId) {
            try {
                $subject = trim((string) ($data['subject'] ?? ''));
                $senderName = trim((string) (($user['first_name'] ?? '') . ' ' . ($user['last_name'] ?? '')))
                    ?: (string) ($user['username'] ?? 'A user');
                $preview = trim((string) $data['message_text']);
                $preview = mb_substr($preview, 0, 240);
                $this->notificationRepo->create([
                    'sender_id' => (int) ($user['user_id'] ?? 0) ?: null,
                    'institution_id' => (int) ($user['institution_id'] ?? 1),
                    'user_id' => (int) $data['receiver_id'],
                    'title' => $subject !== '' ? $subject : 'New message from ' . $senderName,
                    'message' => $preview,
                    'notification_type' => 'message_received',
                    'link' => '/messages',
                ]);
            } catch (\Throwable $error) {
                error_log('MessageController::send notification error: ' . $error->getMessage());
            }

            Response::success([
                'message' => 'Message sent successfully',
                'message_id' => $messageId
            ], 201);
        } else {
            Response::serverError('Failed to send message');
        }
    }

    /**
     * Mark message as read
     * PUT /messages/{uuid}/read
     */
    public function markAsRead(array $user, string $uuid): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $sanitizedUuid = UuidHelper::sanitize($uuid);
        if (!$sanitizedUuid) {
            Response::badRequest('Invalid UUID format');
            return;
        }

        $message = $this->repo->findByUuid($sanitizedUuid);

        if (!$message) {
            Response::notFound('Message not found');
            return;
        }

        $messageId = $message['message_id'];

        // Authorization: only receiver can mark as read
        if ($message['receiver_id'] != $user['user_id']) {
            Response::forbidden('You can only mark your own received messages as read');
            return;
        }

        $success = $this->repo->markAsRead($messageId);

        if ($success) {
            Response::success(['message' => 'Message marked as read']);
        } else {
            Response::serverError('Failed to mark message as read');
        }
    }

    /**
     * Delete message
     * DELETE /messages/{uuid}
     */
    public function delete(array $user, string $uuid): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $sanitizedUuid = UuidHelper::sanitize($uuid);
        if (!$sanitizedUuid) {
            Response::badRequest('Invalid UUID format');
            return;
        }

        $message = $this->repo->findByUuid($sanitizedUuid);

        if (!$message) {
            Response::notFound('Message not found');
            return;
        }

        $messageId = $message['message_id'];

        // Authorization: user must be sender or receiver
        if ($message['sender_id'] != $user['user_id'] && $message['receiver_id'] != $user['user_id']) {
            Response::forbidden('You do not have access to delete this message');
            return;
        }

        $success = $this->repo->delete($messageId);

        if ($success) {
            Response::success(['message' => 'Message deleted successfully']);
        } else {
            Response::serverError('Failed to delete message');
        }
    }

    /**
     * Get unread message count
     * GET /messages/unread-count
     */
    public function getUnreadCount(array $user): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $count = $this->repo->getUnreadCount($user['user_id']);

        Response::success(['unread_count' => $count]);
    }

    /**
     * Get conversation with another user
     * GET /messages/conversation/{userId}
     */
    public function getConversation(array $user, int $userId): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $messages = $this->repo->getConversation($user['user_id'], $userId);

        Response::success(['data' => $messages]);
    }
}
