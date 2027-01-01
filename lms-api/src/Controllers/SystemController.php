<?php

namespace App\Controllers;

use App\Utils\Response;
use App\Middleware\RoleMiddleware;
use App\Repositories\SystemSettingsRepository;

class SystemController
{
    private SystemSettingsRepository $repo;

    private const PUBLIC_CONTACT_KEYS = [
        'contact_office_location',
        'contact_phone',
        'contact_hours',
        'contact_support_email',
        'contact_complaints_email',
    ];

    public function __construct()
    {
        $this->repo = new SystemSettingsRepository();
    }

    public function getSettings(array $user): void
    {
        if (empty($user['is_super_admin'])) {
            Response::forbidden('Only super admins can view system settings');
            return;
        }

        $data = $this->repo->getSettings() ?: [];
        $apiKey = isset($data['agoosms_api_key']) && is_string($data['agoosms_api_key']) ? trim($data['agoosms_api_key']) : '';
        $data['agoosms_api_key_configured'] = $apiKey !== '';
        unset($data['agoosms_api_key']);
        Response::success($data);
    }

    public function getPublicContact(): void
    {
        $settings = $this->repo->getSettings() ?: [];
        $public = [];
        foreach (self::PUBLIC_CONTACT_KEYS as $key) {
            $public[$key] = isset($settings[$key]) && is_string($settings[$key]) ? trim($settings[$key]) : '';
        }
        Response::success($public);
    }

    public function getPublicLanding(): void
    {
        $settings = $this->repo->getSettings() ?: [];
        $team = [];
        if (isset($settings['team_members']) && is_array($settings['team_members'])) {
            foreach ($settings['team_members'] as $member) {
                if (!is_array($member)) continue;
                $normalized = $this->normalizeTeamMember($member);
                if ($normalized['name'] === '' || $normalized['role'] === '') continue;
                if (!$normalized['is_visible']) continue;
                $team[] = $normalized;
            }
        }
        Response::success([
            'team_members' => array_values($team),
        ]);
    }

    public function getSmsBalance(array $user): void
    {
        if (empty($user['is_super_admin'])) {
            Response::forbidden('Only super admins can view SMS balance');
            return;
        }

        $service = new \App\Services\AgooSmsService();
        $balance = $service->getBalance();
        Response::success($balance);
    }

    public function testSms(array $user): void
    {
        if (empty($user['is_super_admin'])) {
            Response::forbidden('Only super admins can send test SMS');
            return;
        }

        $input = json_decode(file_get_contents('php://input'), true) ?: [];
        $phone = trim((string) ($input['phone_number'] ?? $input['phone'] ?? ''));
        $message = trim((string) ($input['message'] ?? ''));

        $errors = [];
        if ($phone === '') {
            $errors['phone_number'] = 'Phone number is required';
        }
        if ($message === '') {
            $errors['message'] = 'Message is required';
        } elseif (mb_strlen($message) > 480) {
            $errors['message'] = 'Message is too long (max 480 characters)';
        }
        if (!empty($errors)) {
            Response::validationError($errors);
            return;
        }

        $service = new \App\Services\AgooSmsService();
        $result = $service->sendWithResult($phone, $message);
        if (!$result['ok']) {
            Response::error($result['message'] ?: 'Failed to send SMS', 400);
            return;
        }

        Response::success(['sent' => true], 200, $result['message']);
    }

    public function updateSettings(array $user): void
    {
        if (empty($user['is_super_admin'])) {
            Response::forbidden('Only super admins can update system settings');
            return;
        }

        $input = json_decode(file_get_contents('php://input'), true);
        if (!is_array($input)) {
            Response::badRequest('Invalid settings payload');
            return;
        }

        // Validate known keys if present
        $errors = [];
        if (array_key_exists('site_name', $input)) {
            if (!is_string($input['site_name']) || trim($input['site_name']) === '') {
                $errors['site_name'] = 'Site name is required';
            } else {
                $input['site_name'] = trim($input['site_name']);
            }
        }
        if (array_key_exists('site_url', $input)) {
            $siteUrl = is_string($input['site_url']) ? trim($input['site_url']) : '';
            $scheme = parse_url($siteUrl, PHP_URL_SCHEME);
            if (
                $siteUrl === ''
                || filter_var($siteUrl, FILTER_VALIDATE_URL) === false
                || !in_array(strtolower((string) $scheme), ['http', 'https'], true)
            ) {
                $errors['site_url'] = 'Enter a valid HTTP or HTTPS site URL';
            } else {
                $input['site_url'] = $siteUrl;
            }
        }
        if (array_key_exists('timezone', $input)) {
            $timezone = is_string($input['timezone']) ? trim($input['timezone']) : '';
            if ($timezone === '') {
                $input['timezone'] = 'UTC';
            } else {
                try {
                    new \DateTimeZone($timezone);
                    $input['timezone'] = $timezone;
                } catch (\Exception $e) {
                    $errors['timezone'] = 'Enter a valid timezone identifier';
                }
            }
        }
        if (array_key_exists('smtp_host', $input)) {
            $smtpHost = is_string($input['smtp_host']) ? trim($input['smtp_host']) : '';
            if ($smtpHost === '' || strlen($smtpHost) > 253 || preg_match('/\s/', $smtpHost)) {
                $errors['smtp_host'] = 'Enter a valid SMTP host';
            } else {
                $input['smtp_host'] = $smtpHost;
            }
        }
        if (array_key_exists('from_address', $input)) {
            $fromAddress = is_string($input['from_address']) ? trim($input['from_address']) : '';
            if (filter_var($fromAddress, FILTER_VALIDATE_EMAIL) === false) {
                $errors['from_address'] = 'Enter a valid sender email address';
            } else {
                $input['from_address'] = $fromAddress;
            }
        }
        if (array_key_exists('smtp_port', $input)) {
            $smtpPort = filter_var($input['smtp_port'], FILTER_VALIDATE_INT);
            if ($smtpPort === false || $smtpPort < 1 || $smtpPort > 65535) {
                $errors['smtp_port'] = 'Enter a valid SMTP port between 1 and 65535';
            } else {
                $input['smtp_port'] = $smtpPort;
            }
        }
        foreach (['enable_email_notifications', 'enable_sms_notifications'] as $notificationSetting) {
            if (array_key_exists($notificationSetting, $input)) {
                $enabled = filter_var($input[$notificationSetting], FILTER_VALIDATE_INT);
                if (!in_array($enabled, [0, 1], true)) {
                    $errors[$notificationSetting] = 'Choose either enabled or disabled';
                } else {
                    $input[$notificationSetting] = $enabled;
                }
            }
        }

        $contactStringLimits = [
            'contact_office_location' => 500,
            'contact_phone' => 100,
            'contact_hours' => 300,
        ];
        foreach ($contactStringLimits as $field => $max) {
            if (array_key_exists($field, $input)) {
                $value = is_string($input[$field]) ? trim($input[$field]) : '';
                if (strlen($value) > $max) {
                    $errors[$field] = 'Value is too long';
                } else {
                    $input[$field] = $value;
                }
            }
        }

        $contactEmailFields = ['contact_support_email', 'contact_complaints_email'];
        foreach ($contactEmailFields as $field) {
            if (array_key_exists($field, $input)) {
                $raw = is_string($input[$field]) ? trim($input[$field]) : '';
                if ($raw === '') {
                    $input[$field] = '';
                    continue;
                }
                $parts = array_values(array_filter(array_map('trim', preg_split('/[\s,;]+/', $raw)), fn($v) => $v !== ''));
                $invalid = [];
                foreach ($parts as $part) {
                    if (filter_var($part, FILTER_VALIDATE_EMAIL) === false) {
                        $invalid[] = $part;
                    }
                }
                if (!empty($invalid)) {
                    $errors[$field] = 'Enter valid email address(es), separated by commas';
                } else {
                    $input[$field] = implode(', ', $parts);
                }
            }
        }

        if (array_key_exists('agoosms_sender_id', $input)) {
            $senderId = is_string($input['agoosms_sender_id']) ? trim($input['agoosms_sender_id']) : '';
            if (strlen($senderId) > 20) {
                $errors['agoosms_sender_id'] = 'Sender ID is too long';
            } else {
                $input['agoosms_sender_id'] = $senderId;
            }
        }

        if (array_key_exists('agoosms_api_key', $input)) {
            $apiKey = is_string($input['agoosms_api_key']) ? trim($input['agoosms_api_key']) : '';
            if ($apiKey === '' || $apiKey === '********') {
                unset($input['agoosms_api_key']);
            } elseif (strlen($apiKey) > 255) {
                $errors['agoosms_api_key'] = 'API key is too long';
            } else {
                $input['agoosms_api_key'] = $apiKey;
            }
        }

        if (array_key_exists('team_members', $input)) {
            if (!is_array($input['team_members'])) {
                $errors['team_members'] = 'Team members must be a list';
            } else {
                if (count($input['team_members']) > 12) {
                    $errors['team_members'] = 'Maximum of 12 team members allowed';
                } else {
                    $normalizedMembers = [];
                    foreach ($input['team_members'] as $index => $member) {
                        if (!is_array($member)) {
                            $errors['team_members'] = 'Each team member must be an object';
                            break;
                        }
                        $normalized = $this->normalizeTeamMember($member);
                        $hasAnyValue = $normalized['name'] !== '' || $normalized['role'] !== '' || $normalized['image_url'] !== '' || $normalized['email'] !== '' || $normalized['linkedin_url'] !== '' || $normalized['twitter_url'] !== '' || $normalized['github_url'] !== '' || $normalized['dribbble_url'] !== '';
                        if (!$hasAnyValue) {
                            continue;
                        }
                        if ($normalized['name'] === '' || $normalized['role'] === '') {
                            $errors['team_members'] = 'Each team member needs a name and role';
                            break;
                        }
                        $urlFields = ['image_url', 'linkedin_url', 'twitter_url', 'github_url', 'dribbble_url'];
                        foreach ($urlFields as $urlField) {
                            $val = $normalized[$urlField];
                            if ($val !== '' && !$this->isSafePublicUrl($val, $urlField === 'image_url')) {
                                $errors['team_members'] = 'Team member links/images must be valid http(s) URLs or safe relative paths';
                                break 2;
                            }
                        }
                        if ($normalized['email'] !== '' && filter_var($normalized['email'], FILTER_VALIDATE_EMAIL) === false) {
                            $errors['team_members'] = 'Team member email is invalid';
                            break;
                        }
                        $normalized['sort_order'] = $index;
                        $normalizedMembers[] = $normalized;
                    }
                    if (!isset($errors['team_members'])) {
                        $input['team_members'] = array_values($normalizedMembers);
                    }
                }
            }
        }

        if (!empty($errors)) {
            Response::validationError($errors);
            return;
        }

        $existing = $this->repo->getSettings();
        $merged = array_replace_recursive($existing ?: [], $input);
        if (array_key_exists('team_members', $input)) {
            // Arrays must be replaced, not recursively merged, so deletions/reordering persist.
            $merged['team_members'] = $input['team_members'];
        }

        if (!$this->repo->saveSettings($merged)) {
            Response::serverError('Failed to save settings');
            return;
        }

        Response::success($merged, 200, 'Settings saved');
    }

    private function normalizeTeamMember(array $member): array
    {
        $clean = static function ($value): string {
            $v = isset($value) && is_string($value) ? trim($value) : '';
            return $v === '#' ? '' : $v;
        };
        $name = $clean($member['name'] ?? '');
        $role = $clean($member['role'] ?? '');
        $imageUrl = $clean($member['image_url'] ?? '');
        $linkedin = $clean($member['linkedin_url'] ?? '');
        $twitter = $clean($member['twitter_url'] ?? '');
        $github = $clean($member['github_url'] ?? '');
        $dribbble = $clean($member['dribbble_url'] ?? '');
        $email = $clean($member['email'] ?? '');

        $isVisible = true;
        if (array_key_exists('is_visible', $member)) {
            $v = filter_var($member['is_visible'], FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE);
            $isVisible = $v === null ? true : $v;
        }

        $sortOrder = 0;
        if (isset($member['sort_order']) && is_numeric($member['sort_order'])) {
            $sortOrder = (int) $member['sort_order'];
        }

        return [
            'name' => mb_substr($name, 0, 80),
            'role' => mb_substr($role, 0, 80),
            'image_url' => mb_substr($imageUrl, 0, 500),
            'linkedin_url' => mb_substr($linkedin, 0, 500),
            'twitter_url' => mb_substr($twitter, 0, 500),
            'github_url' => mb_substr($github, 0, 500),
            'dribbble_url' => mb_substr($dribbble, 0, 500),
            'email' => mb_substr($email, 0, 150),
            'is_visible' => $isVisible,
            'sort_order' => $sortOrder,
        ];
    }

    private function isSafePublicUrl(string $url, bool $allowRelative): bool
    {
        if ($url === '') return true;
        if (preg_match('/[\r\n]/', $url)) return false;
        if ($allowRelative && (str_starts_with($url, '/') || str_starts_with($url, 'assets/') || str_starts_with($url, './') || str_starts_with($url, '../'))) {
            return !str_starts_with($url, '//');
        }
        $parts = parse_url($url);
        if (!is_array($parts) || empty($parts['scheme'])) return false;
        $scheme = strtolower((string) $parts['scheme']);
        return in_array($scheme, ['http', 'https'], true);
    }
}
