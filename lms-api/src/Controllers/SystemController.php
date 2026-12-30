<?php

namespace App\Controllers;

use App\Utils\Response;
use App\Middleware\RoleMiddleware;
use App\Repositories\SystemSettingsRepository;

class SystemController
{
    private SystemSettingsRepository $repo;

    public function __construct()
    {
        $this->repo = new SystemSettingsRepository();
    }

    public function getSettings(array $user): void
    {
        $roleMiddleware = new RoleMiddleware($user);
        if (!$roleMiddleware->isAdmin() && empty($user['is_super_admin'])) {
            Response::forbidden('Only admins or super admins can view system settings');
            return;
        }

        $data = $this->repo->getSettings();
        Response::success($data);
    }

    public function updateSettings(array $user): void
    {
        $roleMiddleware = new RoleMiddleware($user);
        if (!$roleMiddleware->isAdmin() && empty($user['is_super_admin'])) {
            Response::forbidden('Only admins or super admins can update system settings');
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
