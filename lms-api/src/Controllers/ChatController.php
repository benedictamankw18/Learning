<?php

namespace App\Controllers;

use App\Repositories\ChatRepository;
use App\Repositories\NotificationRepository;
use App\Repositories\UserRepository;
use App\Repositories\InstitutionRepository;
use App\Utils\Response;
use App\Utils\UuidHelper;
use App\Security\AccessControl;

class ChatController
{
    private ChatRepository $repo;
    private NotificationRepository $notificationRepo;
    private UserRepository $userRepo;
    private InstitutionRepository $institutionRepo;

    public function __construct()
    {
        $this->repo = new ChatRepository();
        $this->notificationRepo = new NotificationRepository();
        $this->userRepo = new UserRepository();
        $this->institutionRepo = new InstitutionRepository();
    }

    private function institutionId(array $user): ?int
    {
        return isset($user['institution_id']) ? (int) $user['institution_id'] : null;
    }

    private function parseBody(): array
    {
        $body = json_decode(file_get_contents('php://input'), true);
        return is_array($body) ? $body : [];
    }

    private function requireRoomMember(?array $room): bool
    {
        if (!$room) {
            Response::notFound('Chat room not found');
            return false;
        }

        return true;
    }

    private function isMessagingLocked(array $user): bool
    {
        $institutionId = $this->institutionId($user);
        if (!$institutionId) return false;
        $settings = $this->institutionRepo->getSettings($institutionId);
        return !empty($settings['messages_locked']);
    }

    private function ensureMessagingEnabled(array $user): bool
    {
        if ($this->isMessagingLocked($user)) {
            Response::error('Messaging is locked by your institution administrator.', 403);
            return false;
        }
        return true;
    }

    private function ensureRoomNotBlocked(array $room): bool
    {
        if (!empty($room['is_blocked'])) {
            Response::error('This chat has been blocked by an administrator.', 403);
            return false;
        }
        return true;
    }

    private function isAdminUser(array $user): bool
    {
        $role = strtolower((string) ($user['role'] ?? ''));
        if (in_array($role, ['admin', 'super_admin', 'superadmin'], true)) return true;
        return !empty($user['is_super_admin']) || (isset($user['role_id']) && (int)$user['role_id'] === 1);
    }

    /**
     * GET /chat/rooms
     */
    public function index(array $user): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $userId = (int) $user['user_id'];
        $institutionId = $this->institutionId($user);

        Response::success([
            'rooms' => $this->repo->getRoomsForUser($userId, $institutionId),
            'unread_count' => $this->repo->countUnreadForUser($userId, $institutionId),
        ]);
    }

    /**
     * POST /chat/rooms
     */
    public function store(array $user): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $body = $this->parseBody();
        $roomType = $body['room_type'] ?? 'direct';
        $userId = (int) $user['user_id'];
        $institutionId = $this->institutionId($user);

        if ($roomType === 'direct') {
            $otherUserId = isset($body['other_user_id']) ? (int) $body['other_user_id'] : 0;
            if ($otherUserId <= 0 || $otherUserId === $userId) {
                Response::validationError(['other_user_id' => 'A valid different user is required for direct chat']);
                return;
            }

            $otherUser = $this->userRepo->findById($otherUserId);
            if (!$otherUser || (int) ($otherUser['institution_id'] ?? 0) !== (int) ($institutionId ?? 0)) {
                Response::forbidden('You can only start direct chats with users in your institution');
                return;
            }

            $roomId = $this->repo->createDirectRoom($userId, $otherUserId, $institutionId);
            if (!$roomId) {
                Response::serverError('Failed to create direct chat room');
                return;
            }

            $room = $this->repo->getRoomsForUser($userId, $institutionId);
            Response::success(['room_id' => $roomId, 'rooms' => $room], 201);
            return;
        }

        $errors = [];
        if ($roomType !== 'group' && $roomType !== 'broadcast') {
            $errors['room_type'] = 'Room type must be direct, group, or broadcast';
        }
        if (empty($body['room_name'])) {
            $errors['room_name'] = 'Room name is required for group chat';
        }

        if (!empty($errors)) {
            Response::validationError($errors);
            return;
        }

        foreach (array_map('intval', $body['member_ids'] ?? []) as $memberId) {
            if ($memberId <= 0) {
                continue;
            }
            $member = $this->userRepo->findById($memberId);
            if (!$member || (int) ($member['institution_id'] ?? 0) !== (int) ($institutionId ?? 0)) {
                Response::forbidden('All group members must belong to your institution');
                return;
            }
        }

        $roomId = $this->repo->createGroupRoom([
            'institution_id' => $institutionId,
            'room_type' => $roomType,
            'room_name' => $body['room_name'] ?? null,
            'room_avatar' => $body['room_avatar'] ?? null,
            'room_description' => $body['room_description'] ?? null,
            'category_type' => $body['category_type'] ?? 'custom',
            'category_ref_id' => isset($body['category_ref_id']) ? (int) $body['category_ref_id'] : null,
            'category_label' => $body['category_label'] ?? null,
            'member_ids' => $body['member_ids'] ?? [],
        ], $userId);

        if (!$roomId) {
            Response::serverError('Failed to create chat room');
            return;
        }

        Response::success(['room_id' => $roomId], 201);
    }

    /**
     * GET /chat/rooms/{roomUuid}
     */
    public function show(array $user, string $roomUuid): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $roomUuid = UuidHelper::sanitize($roomUuid);
        if (!$roomUuid) {
            Response::badRequest('Invalid room UUID');
            return;
        }

        $room = $this->repo->findRoomByUuid($roomUuid, (int) $user['user_id']);
        if (!$room && $this->isAdminUser($user)) {
            $candidate = $this->repo->findRoomByUuidAny($roomUuid);
            $roomInstitution = (int) ($candidate['institution_id'] ?? 0);
            $userInstitution = (int) ($user['institution_id'] ?? 0);
            $sameInstitution = $roomInstitution > 0 && $userInstitution > 0 && $roomInstitution === $userInstitution;
            if ($candidate && ($sameInstitution || !empty($user['is_super_admin']))) {
                $room = $candidate;
                $room['__moderation_access__'] = true;
            }
        }
        if (!$this->requireRoomMember($room)) {
            return;
        }

        $room['members'] = $this->repo->getRoomMembers((int) $room['room_id']);
        Response::success(['room' => $room]);
    }

    /**
     * PUT /chat/rooms/{roomUuid}
     */
    public function updateRoom(array $user, string $roomUuid): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $roomUuid = UuidHelper::sanitize($roomUuid);
        if (!$roomUuid) {
            Response::badRequest('Invalid room UUID');
            return;
        }

        $room = $this->repo->findRoomByUuid($roomUuid, (int) $user['user_id']);
        if (!$this->requireRoomMember($room)) {
            return;
        }

        if (($room['room_type'] ?? '') !== 'group' && ($room['room_type'] ?? '') !== 'broadcast') {
            Response::forbidden('Only group chats can be updated');
            return;
        }

        $currentUserId = (int) $user['user_id'];
        $isSystemAdmin = !empty($user['is_super_admin']) || (isset($user['role_id']) && (int) $user['role_id'] === 1);
        $memberRole = $this->repo->getRoomMemberRole((int) $room['room_id'], $currentUserId);
        $canEdit = $isSystemAdmin || $memberRole === 'admin';
        if (!$canEdit) {
            Response::forbidden('Only group admins can update this room');
            return;
        }

        $body = $this->parseBody();
        $updates = [];
        if (array_key_exists('room_name', $body)) {
            $roomName = trim((string) $body['room_name']);
            if ($roomName === '') {
                Response::validationError(['room_name' => 'Room name cannot be empty']);
                return;
            }
            $updates['room_name'] = $roomName;
        }

        if (array_key_exists('room_description', $body)) {
            $updates['room_description'] = trim((string) $body['room_description']);
        }

        if (array_key_exists('room_avatar', $body)) {
            $updates['room_avatar'] = trim((string) $body['room_avatar']);
        }

        if (empty($updates)) {
            Response::validationError(['payload' => 'No room fields to update']);
            return;
        }

        if (!$this->repo->updateRoom((int) $room['room_id'], $updates)) {
            Response::serverError('Failed to update group chat');
            return;
        }

        Response::success(['message' => 'Group chat updated successfully']);
    }

    /**
     * POST /chat/rooms/{roomUuid}/members
     */
    public function addMembers(array $user, string $roomUuid): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $roomUuid = UuidHelper::sanitize($roomUuid);
        if (!$roomUuid) {
            Response::badRequest('Invalid room UUID');
            return;
        }

        $room = $this->repo->findRoomByUuid($roomUuid, (int) $user['user_id']);
        if (!$this->requireRoomMember($room)) {
            return;
        }

        if (($room['room_type'] ?? '') === 'direct') {
            Response::forbidden('Direct chats cannot be extended');
            return;
        }

        $currentUserId = (int) $user['user_id'];
        $isSystemAdmin = !empty($user['is_super_admin']) || (isset($user['role_id']) && (int) $user['role_id'] === 1);
        $memberRole = $this->repo->getRoomMemberRole((int) $room['room_id'], $currentUserId);
        if (!$isSystemAdmin && $memberRole !== 'admin') {
            Response::forbidden('Only group admins can manage members');
            return;
        }

        $body = $this->parseBody();
        $memberIds = $body['member_ids'] ?? [];
        if (!is_array($memberIds) || empty($memberIds)) {
            Response::validationError(['member_ids' => 'member_ids must be a non-empty array']);
            return;
        }

        foreach (array_map('intval', $memberIds) as $memberId) {
            $member = $this->userRepo->findById($memberId);
            if (!$member || (int) ($member['institution_id'] ?? 0) !== (int) ($room['institution_id'] ?? 0)) {
                Response::forbidden('All members must belong to the room institution');
                return;
            }
        }

        $role = in_array(strtolower((string) ($body['member_role'] ?? 'member')), ['admin', 'member'], true)
            ? strtolower((string) $body['member_role'])
            : 'member';

        $added = 0;
        foreach ($memberIds as $memberId) {
            if ($this->repo->addMember((int) $room['room_id'], (int) $memberId, $role)) {
                $added++;
                try {
                    $this->notificationRepo->create([
                        'sender_id' => (int) ($user['user_id'] ?? 0) ?: null,
                        'institution_id' => (int) ($room['institution_id'] ?? ($user['institution_id'] ?? 0)),
                        'user_id' => (int) $memberId,
                        'target_role' => 'user',
                        'title' => 'Added to Chat Room',
                        'message' => 'You were added to ' . (($room['room_name'] ?? '') ?: 'a chat room') . '.',
                        'notification_type' => 'chat_room_member_added',
                        'link' => '/chat/rooms/' . ($room['uuid'] ?? ''),
                    ]);
                } catch (\Throwable $e) {
                    error_log('ChatController::notify addMembers ' . $e->getMessage());
                }
            }
        }

        Response::success(['added' => $added], 'Members added successfully');
    }

    /**
     * DELETE /chat/rooms/{roomUuid}/members/{userId}
     */
    public function removeMember(array $user, string $roomUuid, int $userId): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $roomUuid = UuidHelper::sanitize($roomUuid);
        if (!$roomUuid) {
            Response::badRequest('Invalid room UUID');
            return;
        }

        $memberUserId = (int) $userId;

        $room = $this->repo->findRoomByUuid($roomUuid, (int) $user['user_id']);
        if (!$this->requireRoomMember($room)) {
            return;
        }

        $currentUserId = (int) $user['user_id'];
        $isSelfLeave = $memberUserId === $currentUserId;

        if (($room['room_type'] ?? '') === 'direct' && !$isSelfLeave) {
            Response::forbidden('Direct chats cannot remove other members');
            return;
        }

        if (!$isSelfLeave) {
            $memberRole = $this->repo->getRoomMemberRole((int) $room['room_id'], $currentUserId);
            $isSystemAdmin = AccessControl::isSuperAdmin($user);
            if (!$isSystemAdmin && $memberRole !== 'admin') {
                Response::forbidden('Only group admins can remove members');
                return;
            }
        }

        if (!$this->repo->removeMember((int) $room['room_id'], $memberUserId)) {
            Response::serverError('Failed to remove member');
            return;
        }

        Response::success(['message' => $isSelfLeave ? 'Left chat successfully' : 'Member removed successfully']);
    }

    /**
     * GET /chat/rooms/{roomUuid}/messages
     */
    public function messages(array $user, string $roomUuid): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $roomUuid = UuidHelper::sanitize($roomUuid);
        if (!$roomUuid) {
            Response::badRequest('Invalid room UUID');
            return;
        }

        $room = $this->repo->findRoomByUuid($roomUuid, (int) $user['user_id']);
        if (!$room && $this->isAdminUser($user)) {
            $candidate = $this->repo->findRoomByUuidAny($roomUuid);
            $roomInstitution = (int) ($candidate['institution_id'] ?? 0);
            $userInstitution = (int) ($user['institution_id'] ?? 0);
            $sameInstitution = $roomInstitution > 0 && $userInstitution > 0 && $roomInstitution === $userInstitution;
            if ($candidate && ($sameInstitution || !empty($user['is_super_admin']))) {
                $room = $candidate;
            }
        }
        if (!$this->requireRoomMember($room)) {
            return;
        }

        $limit = min(100, max(1, (int) ($_GET['limit'] ?? 30)));
        $before = isset($_GET['before']) ? trim((string) $_GET['before']) : null;

        $messages = $this->repo->getMessages((int) $room['room_id'], $limit, $before ?: null);
        Response::success(['messages' => $messages]);
    }

    /**
     * POST /chat/rooms/{roomUuid}/messages
     */
    public function sendMessage(array $user, string $roomUuid): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $roomUuid = UuidHelper::sanitize($roomUuid);
        if (!$roomUuid) {
            Response::badRequest('Invalid room UUID');
            return;
        }

        $room = $this->repo->findRoomByUuid($roomUuid, (int) $user['user_id']);
        if (!$this->requireRoomMember($room)) {
            return;
        }
        if (!$this->ensureRoomNotBlocked($room)) {
            return;
        }

        $body = $this->parseBody();
        $hasAttachments = !empty($body['attachments']) && is_array($body['attachments']);
        $messageText = isset($body['message_text']) ? trim((string) $body['message_text']) : '';
        if ($messageText === '' && !$hasAttachments) {
            Response::validationError(['message_text' => 'Message text is required']);
            return;
        }

        if (!isset($body['message_type']) || trim((string) $body['message_type']) === '') {
            $body['message_type'] = $hasAttachments ? ($messageText !== '' ? 'mixed' : 'attachment') : 'text';
        }

        $messageId = $this->repo->sendMessage((int) $room['room_id'], (int) $user['user_id'], $body);
        if (!$messageId) {
            Response::serverError('Failed to send message');
            return;
        }

        Response::success(['message_id' => $messageId], 'Message sent successfully', 201);
    }

    /**
     * PUT /chat/messages/{messageUuid}
     */
    public function updateMessage(array $user, string $messageUuid): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $messageUuid = UuidHelper::sanitize($messageUuid);
        if (!$messageUuid) {
            Response::badRequest('Invalid message UUID');
            return;
        }

        $message = $this->repo->findMessageByUuid($messageUuid);
        if (!$message) {
            Response::notFound('Message not found');
            return;
        }

        $roomUuidForMessage = $this->repo->getRoomUuidById((int) $message['room_id']);
        $room = $roomUuidForMessage
            ? $this->repo->findRoomByUuid($roomUuidForMessage, (int) $user['user_id'])
            : null;
        if (!$room) {
            Response::forbidden('You do not have access to update this message');
            return;
        }
        if (!$this->ensureRoomNotBlocked($room)) {
            return;
        }

        if ((int) $message['sender_id'] !== (int) $user['user_id']) {
            Response::forbidden('You can only edit your own messages');
            return;
        }

        $body = $this->parseBody();
        $messageText = isset($body['message_text']) ? trim((string) $body['message_text']) : '';
        $existingAttachments = $this->repo->getMessageAttachments((int) $message['chat_message_id']);
        if ($messageText === '' && empty($existingAttachments)) {
            Response::validationError(['message_text' => 'Message text is required']);
            return;
        }

        $messageType = isset($body['message_type']) ? trim((string) $body['message_type']) : '';
        if ($messageType === '') {
            $messageType = !empty($existingAttachments)
                ? ($messageText !== '' ? 'mixed' : 'attachment')
                : 'text';
        }

        if (!$this->repo->updateMessage((int) $message['chat_message_id'], $messageText !== '' ? $messageText : null, $messageType)) {
            Response::serverError('Failed to update message');
            return;
        }

        Response::success(['message_uuid' => $messageUuid, 'is_edited' => true], 'Message updated successfully');
    }

    /**
     * POST /chat/messages/{messageUuid}/reply
     */
    public function replyToMessage(array $user, string $messageUuid): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $messageUuid = UuidHelper::sanitize($messageUuid);
        if (!$messageUuid) {
            Response::badRequest('Invalid message UUID');
            return;
        }

        $message = $this->repo->findMessageByUuid($messageUuid);
        if (!$message) {
            Response::notFound('Message not found');
            return;
        }

        $roomUuidForMessage = $this->repo->getRoomUuidById((int) $message['room_id']);
        $room = $roomUuidForMessage
            ? $this->repo->findRoomByUuid($roomUuidForMessage, (int) $user['user_id'])
            : null;
        if (!$room) {
            Response::forbidden('You do not have access to reply to this message');
            return;
        }
        if (!$this->ensureRoomNotBlocked($room)) {
            return;
        }

        $body = $this->parseBody();
        $hasAttachments = !empty($body['attachments']) && is_array($body['attachments']);
        $messageText = isset($body['message_text']) ? trim((string) $body['message_text']) : '';
        if ($messageText === '' && !$hasAttachments) {
            Response::validationError(['message_text' => 'Message text is required']);
            return;
        }

        if (!isset($body['message_type']) || trim((string) $body['message_type']) === '') {
            $body['message_type'] = $hasAttachments ? ($messageText !== '' ? 'mixed' : 'attachment') : 'text';
        }
        $body['reply_to_message_id'] = (int) $message['chat_message_id'];

        $messageId = $this->repo->sendMessage((int) $message['room_id'], (int) $user['user_id'], $body);
        if (!$messageId) {
            Response::serverError('Failed to send reply');
            return;
        }

        Response::success(['message_id' => $messageId, 'reply_to_uuid' => $messageUuid], 'Reply sent successfully', 201);
    }

    /**
     * POST /chat/messages/{messageUuid}/forward
     */
    public function forwardMessage(array $user, string $messageUuid): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $messageUuid = UuidHelper::sanitize($messageUuid);
        if (!$messageUuid) {
            Response::badRequest('Invalid message UUID');
            return;
        }

        $sourceMessage = $this->repo->findMessageByUuid($messageUuid);
        if (!$sourceMessage) {
            Response::notFound('Message not found');
            return;
        }

        $sourceRoomUuid = $this->repo->getRoomUuidById((int) $sourceMessage['room_id']);
        $sourceRoom = $sourceRoomUuid
            ? $this->repo->findRoomByUuid($sourceRoomUuid, (int) $user['user_id'])
            : null;
        if (!$sourceRoom) {
            Response::forbidden('You do not have access to forward this message');
            return;
        }

        $body = $this->parseBody();
        $targetRoomUuid = UuidHelper::sanitize((string) ($body['target_room_uuid'] ?? ''));
        if (!$targetRoomUuid) {
            Response::validationError(['target_room_uuid' => 'A valid target room UUID is required']);
            return;
        }

        $targetRoom = $this->repo->findRoomByUuid($targetRoomUuid, (int) $user['user_id']);
        if (!$targetRoom) {
            Response::forbidden('You do not have access to the target room');
            return;
        }
        if (!$this->ensureRoomNotBlocked($targetRoom)) {
            return;
        }

        $attachments = $this->repo->getMessageAttachments((int) $sourceMessage['chat_message_id']);
        $messageText = isset($body['message_text'])
            ? trim((string) $body['message_text'])
            : trim((string) ($sourceMessage['message_text'] ?? ''));

        if ($messageText === '' && empty($attachments)) {
            Response::validationError(['message_text' => 'Message text is required']);
            return;
        }

        $payload = [
            'message_text' => $messageText !== '' ? $messageText : null,
            'attachments' => $attachments,
        ];
        $payload['message_type'] = !empty($attachments)
            ? ($messageText !== '' ? 'mixed' : 'attachment')
            : 'text';

        $newMessageId = $this->repo->sendMessage((int) $targetRoom['room_id'], (int) $user['user_id'], $payload);
        if (!$newMessageId) {
            Response::serverError('Failed to forward message');
            return;
        }

        Response::success([
            'message_id' => $newMessageId,
            'target_room_uuid' => $targetRoomUuid,
            'forwarded_from_uuid' => $messageUuid,
        ], 'Message forwarded successfully', 201);
    }

    /**
     * PUT /chat/messages/{messageUuid}/read
     */
    public function markAsRead(array $user, string $messageUuid): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $messageUuid = UuidHelper::sanitize($messageUuid);
        if (!$messageUuid) {
            Response::badRequest('Invalid message UUID');
            return;
        }

        $message = $this->repo->findMessageByUuid($messageUuid);
        if (!$message) {
            Response::notFound('Message not found');
            return;
        }

        $roomUuidForMessage = $this->repo->getRoomUuidById((int) $message['room_id']);
        $room = $roomUuidForMessage
            ? $this->repo->findRoomByUuid($roomUuidForMessage, (int) $user['user_id'])
            : null;
        if (!$room) {
            Response::forbidden('You do not have access to this message');
            return;
        }

        if (!$this->repo->markMessageRead((int) $message['room_id'], (int) $user['user_id'], (int) $message['chat_message_id'])) {
            Response::serverError('Failed to mark message as read');
            return;
        }

        Response::success(['message' => 'Message marked as read']);
    }

    /**
     * DELETE /chat/messages/{messageUuid}
     */
    public function deleteMessage(array $user, string $messageUuid): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $messageUuid = UuidHelper::sanitize($messageUuid);
        if (!$messageUuid) {
            Response::badRequest('Invalid message UUID');
            return;
        }

        $message = $this->repo->findMessageByUuid($messageUuid);
        if (!$message) {
            Response::notFound('Message not found');
            return;
        }

        $roomUuidForMessage = $this->repo->getRoomUuidById((int) $message['room_id']);
        $room = $roomUuidForMessage
            ? $this->repo->findRoomByUuid($roomUuidForMessage, (int) $user['user_id'])
            : null;
        if (!$room) {
            Response::forbidden('You do not have access to delete this message');
            return;
        }

        if ((int) $message['sender_id'] !== (int) $user['user_id']) {
            Response::forbidden('You can only delete your own messages');
            return;
        }

        if (!$this->repo->softDeleteMessage((int) $message['chat_message_id'], (int) $user['user_id'])) {
            Response::serverError('Failed to delete message');
            return;
        }

        Response::success(['message' => 'Message deleted successfully']);
    }

    /**
     * PUT /chat/rooms/{roomUuid}/block
     * Admin-only: block/unblock a chat room.
     */
    public function blockRoom(array $user, string $roomUuid): void
    {
        if (!$this->isAdminUser($user)) {
            Response::forbidden('Admin access required');
            return;
        }
        $roomUuid = UuidHelper::sanitize($roomUuid);
        if (!$roomUuid) { Response::badRequest('Invalid room UUID'); return; }
        $room = $this->repo->findRoomByUuid($roomUuid, (int) $user['user_id']);
        if (!$room) {
            // Admin may not be a member; try lookup by UUID without membership.
            $room = $this->repo->findRoomByUuidAny($roomUuid);
        }
        if (!$room) { Response::notFound('Chat room not found'); return; }

        $roomInstitution = (int) ($room['institution_id'] ?? 0);
        $userInstitution = (int) ($user['institution_id'] ?? 0);
        if (!$this->isAdminUser($user) || ($roomInstitution > 0 && $userInstitution > 0 && $roomInstitution !== $userInstitution && empty($user['is_super_admin']))) {
            Response::forbidden('You do not have access to this room');
            return;
        }

        $body = $this->parseBody();
        $blocked = !empty($body['blocked']);
        $reason = isset($body['reason']) ? trim((string)$body['reason']) : null;
        if ($reason !== null && strlen($reason) > 255) $reason = substr($reason, 0, 255);

        if (!$this->repo->setRoomBlocked((int)$room['room_id'], $blocked, (int)$user['user_id'], $reason)) {
            Response::serverError('Failed to update room block status');
            return;
        }

        Response::success([
            'room_id' => (int)$room['room_id'],
            'is_blocked' => $blocked ? 1 : 0,
            'block_reason' => $blocked ? $reason : null,
            'message' => $blocked ? 'Chat blocked successfully' : 'Chat unblocked successfully',
        ]);
    }

    /**
     * PUT /chat/messages/{messageUuid}/block
     * Admin-only: block/unblock an individual message.
     */
    public function blockMessage(array $user, string $messageUuid): void
    {
        if (!$this->isAdminUser($user)) {
            Response::forbidden('Admin access required');
            return;
        }
        $messageUuid = UuidHelper::sanitize($messageUuid);
        if (!$messageUuid) { Response::badRequest('Invalid message UUID'); return; }

        $message = $this->repo->findMessageByUuid($messageUuid);
        if (!$message) { Response::notFound('Message not found'); return; }

        $room = $this->repo->findRoomByIdPublic((int)$message['room_id']);
        if (!$room) { Response::notFound('Chat room not found'); return; }

        $roomInstitution = (int) ($room['institution_id'] ?? 0);
        $userInstitution = (int) ($user['institution_id'] ?? 0);
        if ($roomInstitution > 0 && $userInstitution > 0 && $roomInstitution !== $userInstitution && empty($user['is_super_admin'])) {
            Response::forbidden('You do not have access to this message');
            return;
        }

        $body = $this->parseBody();
        $blocked = !empty($body['blocked']);

        if (!$this->repo->setMessageBlocked((int)$message['chat_message_id'], $blocked, (int)$user['user_id'])) {
            Response::serverError('Failed to update message block status');
            return;
        }

        Response::success([
            'message_uuid' => $messageUuid,
            'is_blocked' => $blocked ? 1 : 0,
            'message' => $blocked ? 'Message blocked successfully' : 'Message unblocked successfully',
        ]);
    }

    /**
     * POST /chat/rooms/{roomUuid}/report
     * Report a room/user to institution admins via in-app notifications.
     */
    public function reportRoom(array $user, string $roomUuid): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $roomUuid = UuidHelper::sanitize($roomUuid);
        if (!$roomUuid) {
            Response::badRequest('Invalid room UUID');
            return;
        }

        $room = $this->repo->findRoomByUuid($roomUuid, (int) $user['user_id']);
        if (!$this->requireRoomMember($room)) {
            return;
        }

        $institutionId = (int) ($room['institution_id'] ?? $this->institutionId($user) ?? 0);
        if ($institutionId <= 0) {
            Response::error('Unable to resolve institution for this report', 400);
            return;
        }

        $reporterId = (int) $user['user_id'];
        $admins = $this->userRepo->getInstitutionAdmins($institutionId);
        $recipients = array_values(array_filter($admins, static function ($admin) use ($reporterId) {
            return (int) ($admin['user_id'] ?? 0) > 0 && (int) ($admin['user_id'] ?? 0) !== $reporterId;
        }));

        if (empty($recipients)) {
            Response::error('No other institution admins found to receive this report.', 409);
            return;
        }

        $reporterName = trim((string) (($user['first_name'] ?? '') . ' ' . ($user['last_name'] ?? '')));
        if ($reporterName === '') {
            $reporterName = (string) ($user['username'] ?? $user['email'] ?? 'User');
        }

        $roomType = (string) ($room['room_type'] ?? '');
        $roomName = trim((string) ($room['display_name'] ?? $room['room_name'] ?? 'Chat'));
        if ($roomName === '') $roomName = 'Chat';

        $roomUuidValue = (string) ($room['uuid'] ?? $roomUuid);

        if ($roomType === 'direct') {
            $members = $this->repo->getRoomMembers((int) $room['room_id']);
            $peer = null;
            foreach ($members as $member) {
                if ((int) ($member['user_id'] ?? 0) !== $reporterId) { $peer = $member; break; }
            }
            $peerName = trim((string) (($peer['first_name'] ?? '') . ' ' . ($peer['last_name'] ?? '')));
            if ($peerName === '') $peerName = (string) ($peer['username'] ?? $peer['email'] ?? 'User');
            $title = 'Reported user in chat: ' . $peerName;
            $message = $reporterName . ' reported user ' . $peerName . ' from chat "' . $roomName . '". Room UUID: ' . $roomUuidValue;
        } else {
            $title = 'Reported group chat: ' . $roomName;
            $message = 'Group chat "' . $roomName . '" (ID: ' . (string) ((int) ($room['room_id'] ?? 0)) . ') was reported by ' . $reporterName . '. Room UUID: ' . $roomUuidValue;
        }

        $link = '#messages?moderateRoom=' . rawurlencode($roomUuidValue);

        $delivered = 0;
        foreach ($recipients as $admin) {
            try {
                $id = $this->notificationRepo->create([
                    'institution_id' => $institutionId,
                    'sender_id' => $reporterId,
                    'user_id' => (int) $admin['user_id'],
                    'target_role' => 'admin',
                    'title' => $title,
                    'message' => $message,
                    'notification_type' => 'Chat report',
                    'link' => $link,
                ]);
                if ($id > 0) $delivered++;
            } catch (\Throwable $e) {
                error_log('Chat report notification error: ' . $e->getMessage());
            }
        }

        if ($delivered <= 0) {
            Response::serverError('Failed to send report to institution admins.');
            return;
        }

        Response::success([
            'message' => 'Report sent to ' . $delivered . ' institution admin(s).',
            'delivered' => $delivered,
            'room_uuid' => $roomUuidValue,
        ]);
    }

    /**
     * GET /chat/unread-messages
     * Get unread messages for admin notification dropdown
     */
    public function getUnreadMessages(array $user): void
    {
        if (!$this->ensureMessagingEnabled($user)) return;
        $userId = (int) $user['user_id'];
        $institutionId = $this->institutionId($user);

        $result = $this->repo->getUnreadMessagesForUser($userId, $institutionId, 50);

        Response::success([
            'messages' => $result['messages'],
            'unread_count' => $result['unread_count'],
        ]);
    }

}