<?php

namespace App\Services;

class AgooSmsService
{
    private const SEND_ENDPOINT = 'https://api.agoosms.com/v1/sms/send';
    private const BULK_ENDPOINT = 'https://api.agoosms.com/v1/sms/send-bulk';
    private const MAX_MESSAGE_LENGTH = 480;
    private const MAX_BULK_RECIPIENTS = 1000;

    /** @var callable|null */
    private $transport;
    private string $apiKey;
    private string $senderId;

    public function __construct(
        ?callable $transport = null,
        ?string $apiKey = null,
        ?string $senderId = null
    ) {
        $this->transport = $transport;
        $this->apiKey = trim($apiKey ?? (string) ($_ENV['AGOOSMS_API_KEY'] ?? ''));
        $this->senderId = trim($senderId ?? (string) ($_ENV['AGOOSMS_SENDER_ID'] ?? ''));
    }

    public function isConfigured(): bool
    {
        return $this->apiKey !== '' && $this->senderId !== '';
    }

    public function send(string $phoneNumber, string $message): bool
    {
        if (!$this->isConfigured()) {
            return false;
        }

        $phoneNumber = $this->normalizePhoneNumber($phoneNumber);
        if ($phoneNumber === null || trim($message) === '') {
            error_log('AgooSMS send skipped: invalid phone number or empty message');
            return false;
        }

        $response = $this->post(self::SEND_ENDPOINT, [
            'to' => $phoneNumber,
            'message' => $this->limitMessage($message),
            'senderId' => $this->senderId,
        ]);

        return $response !== null;
    }

    /**
     * Send one identical message to a batch of recipients.
     *
     * @param array<int, string> $phoneNumbers
     */
    public function sendBulk(array $phoneNumbers, string $message): int
    {
        if (!$this->isConfigured()) {
            return 0;
        }

        $recipients = [];
        foreach ($phoneNumbers as $phoneNumber) {
            $normalized = $this->normalizePhoneNumber($phoneNumber);
            if ($normalized !== null) {
                $recipients[] = $normalized;
            }
        }
        $recipients = array_values(array_unique($recipients));

        if (!$recipients || trim($message) === '') {
            error_log('AgooSMS bulk send skipped: no valid recipients or empty message');
            return 0;
        }
        if (count($recipients) > self::MAX_BULK_RECIPIENTS) {
            error_log('AgooSMS bulk send skipped: recipient limit exceeded');
            return 0;
        }

        $response = $this->post(self::BULK_ENDPOINT, [
            'recipients' => $recipients,
            'message' => $this->limitMessage($message),
            'senderId' => $this->senderId,
        ]);
        if ($response === null) {
            return 0;
        }

        $sentCount = filter_var($response['data']['recipientCount'] ?? null, FILTER_VALIDATE_INT);
        if ($sentCount === false || $sentCount < 0 || $sentCount > count($recipients)) {
            error_log('AgooSMS bulk response did not contain a valid recipient count');
            return 0;
        }

        return $sentCount;
    }

    private function post(string $endpoint, array $payload): ?array
    {
        $body = json_encode($payload, JSON_UNESCAPED_UNICODE);
        if (!is_string($body)) {
            error_log('AgooSMS request failed: could not encode message payload');
            return null;
        }

        try {
            if ($this->transport !== null) {
                $response = ($this->transport)(
                    $endpoint,
                    [
                        'X-API-Key: ' . $this->apiKey,
                        'Content-Type: application/json',
                    ],
                    $body
                );
            } else {
                $response = $this->request($endpoint, $body);
            }
        } catch (\Throwable $error) {
            error_log('AgooSMS request failed: ' . $error->getMessage());
            return null;
        }

        if (!is_array($response) || (int) ($response['status'] ?? 0) < 200
            || (int) ($response['status'] ?? 0) >= 300) {
            $status = is_array($response) ? (int) ($response['status'] ?? 0) : 0;
            error_log('AgooSMS request failed with HTTP status ' . $status);
            return null;
        }

        $decoded = json_decode((string) ($response['body'] ?? ''), true);
        if (!is_array($decoded) || ($decoded['success'] ?? false) !== true) {
            error_log('AgooSMS request failed: response did not report success');
            return null;
        }

        return $decoded;
    }

    private function request(string $endpoint, string $payload): array
    {
        $context = stream_context_create([
            'http' => [
                'method' => 'POST',
                'header' => "X-API-Key: {$this->apiKey}\r\nContent-Type: application/json\r\n",
                'content' => $payload,
                'timeout' => 10,
                'ignore_errors' => true,
            ],
        ]);
        $body = @file_get_contents($endpoint, false, $context);
        $status = 0;

        foreach ($http_response_header ?? [] as $header) {
            if (preg_match('/^HTTP\/\S+\s+(\d{3})\b/', $header, $matches)) {
                $status = (int) $matches[1];
            }
        }

        if ($body === false && $status === 0) {
            $error = error_get_last();
            throw new \RuntimeException((string) ($error['message'] ?? 'No response from AgooSMS'));
        }

        return ['status' => $status, 'body' => (string) $body];
    }

    private function limitMessage(string $message): string
    {
        return mb_substr(trim($message), 0, self::MAX_MESSAGE_LENGTH);
    }

    private function normalizePhoneNumber(string $phoneNumber): ?string
    {
        $phoneNumber = preg_replace('/[\s().-]+/', '', trim($phoneNumber));
        if (!is_string($phoneNumber) || $phoneNumber === '') {
            return null;
        }

        if (str_starts_with($phoneNumber, '00')) {
            $phoneNumber = '+' . substr($phoneNumber, 2);
        }
        if (preg_match('/^0\d{9}$/', $phoneNumber)) {
            $phoneNumber = '+233' . substr($phoneNumber, 1);
        } elseif (preg_match('/^233\d{9}$/', $phoneNumber)) {
            $phoneNumber = '+' . $phoneNumber;
        }

        return preg_match('/^\+233\d{9}$/', $phoneNumber) ? $phoneNumber : null;
    }
}
