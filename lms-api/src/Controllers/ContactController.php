<?php

namespace App\Controllers;

use App\Utils\Response;
use App\Utils\Validator;
use App\Services\EmailService;
use App\Repositories\SystemSettingsRepository;

class ContactController
{
    public function send(): void
    {
        $input = json_decode(file_get_contents('php://input'), true) ?: [];

        $v = new Validator([
            'name' => $input['name'] ?? '',
            'email' => $input['email'] ?? '',
            'subject' => $input['subject'] ?? '',
            'message' => $input['message'] ?? '',
        ]);

        $v->required(['name', 'email', 'subject', 'message'])->email('email');

        if ($v->fails()) {
            Response::validationError($v->getErrors());
            return;
        }

        $emailService = new EmailService();
        if (!$emailService->isEnabled()) {
            Response::serverError('Email service is not configured on the server');
            return;
        }

        $settings = [];
        try {
            $settings = (new SystemSettingsRepository())->getSettings() ?: [];
        } catch (\Throwable $e) {
            error_log('Contact form: unable to load system settings: ' . $e->getMessage());
        }

        $recipients = $this->resolveRecipients($settings);
        $toName = trim((string) ($settings['site_name'] ?? $_ENV['MAIL_FROM_NAME'] ?? 'LMS System'));
        if (empty($recipients)) {
            Response::serverError('Contact recipient is not configured. Set support/complaints email in System Settings.');
            return;
        }

        $subject = "[Contact] " . trim((string) $input['subject']);
        $safeName = htmlspecialchars((string) $input['name'], ENT_QUOTES, 'UTF-8');
        $safeEmail = htmlspecialchars((string) $input['email'], ENT_QUOTES, 'UTF-8');
        $safePhone = htmlspecialchars((string) ($input['phone'] ?? ''), ENT_QUOTES, 'UTF-8');
        $safeMessage = nl2br(htmlspecialchars((string) $input['message'], ENT_QUOTES, 'UTF-8'));
        $body = "<p><strong>Name:</strong> {$safeName}</p>"
              . "<p><strong>Email:</strong> {$safeEmail}</p>"
              . "<p><strong>Phone:</strong> {$safePhone}</p>"
              . "<hr/>"
              . "<p>{$safeMessage}</p>";
        $alt = "Name: {$input['name']}\nEmail: {$input['email']}\nPhone: " . ($input['phone'] ?? '') . "\n\nMessage:\n{$input['message']}";

        $sentAny = false;
        foreach ($recipients as $to) {
            $sent = $emailService->send(
                $to,
                $subject,
                $body,
                $toName,
                $alt,
                [],
                (string) $input['email'],
                (string) $input['name']
            );
            $sentAny = $sentAny || $sent;
        }

        if (!$sentAny) {
            Response::serverError('Failed to send message');
            return;
        }

        Response::success(['sent' => true], 200, 'Message sent');
    }

    private function resolveRecipients(array $settings): array
    {
        $candidates = [];
        foreach (['contact_complaints_email', 'contact_support_email'] as $key) {
            $raw = isset($settings[$key]) && is_string($settings[$key]) ? $settings[$key] : '';
            foreach (preg_split('/[\s,;]+/', $raw) as $part) {
                $email = trim((string) $part);
                if ($email !== '' && filter_var($email, FILTER_VALIDATE_EMAIL)) {
                    $candidates[] = strtolower($email);
                }
            }
        }

        if (empty($candidates)) {
            foreach (['MAIL_USERNAME', 'MAIL_FROM_ADDRESS'] as $envKey) {
                $env = trim((string) ($_ENV[$envKey] ?? ''));
                if ($env !== '' && filter_var($env, FILTER_VALIDATE_EMAIL)) {
                    $candidates[] = strtolower($env);
                }
            }
        }

        return array_values(array_unique($candidates));
    }
}
