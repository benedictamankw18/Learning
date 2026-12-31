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

        if (!empty($errors)) {
            Response::validationError($errors);
            return;
        }

        $existing = $this->repo->getSettings();
        $merged = array_replace_recursive($existing ?: [], $input);

        if (!$this->repo->saveSettings($merged)) {
            Response::serverError('Failed to save settings');
            return;
        }

        Response::success($merged, 200, 'Settings saved');
    }
}
