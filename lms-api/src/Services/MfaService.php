<?php

namespace App\Services;

use App\Config\Database;
use PDO;
use RuntimeException;
use Throwable;

class MfaService
{
    private const TOTP_PERIOD = 30;
    private const TOTP_DIGITS = 6;
    private const CHALLENGE_TTL_SECONDS = 300;
    private const MAX_CHALLENGE_ATTEMPTS = 5;
    private const RECOVERY_CODE_COUNT = 10;

    private PDO $db;

    public function __construct()
    {
        $this->db = Database::getInstance()->getConnection();
    }

    public function status(int $userId): array
    {
        $stmt = $this->db->prepare(
            'SELECT enabled_at FROM user_mfa_settings WHERE user_id = :user_id LIMIT 1'
        );
        $stmt->execute(['user_id' => $userId]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        $enabledAt = $row && !empty($row['enabled_at']) ? (string) $row['enabled_at'] : null;

        $remaining = 0;
        if ($enabledAt !== null) {
            $count = $this->db->prepare(
                'SELECT COUNT(*) FROM user_mfa_recovery_codes WHERE user_id = :user_id AND used_at IS NULL'
            );
            $count->execute(['user_id' => $userId]);
            $remaining = (int) $count->fetchColumn();
        }

        return [
            'enabled' => $enabledAt !== null,
            'enabled_at' => $enabledAt,
            'recovery_codes_remaining' => $remaining,
        ];
    }

    public function isEnabled(int $userId): bool
    {
        $stmt = $this->db->prepare(
            'SELECT 1 FROM user_mfa_settings WHERE user_id = :user_id AND enabled_at IS NOT NULL LIMIT 1'
        );
        $stmt->execute(['user_id' => $userId]);
        return (bool) $stmt->fetchColumn();
    }

    public function beginSetup(int $userId): array
    {
        $secret = self::generateSecret();
        $encryptedSecret = self::encryptSecret($secret);

        $this->db->beginTransaction();
        try {
            $stmt = $this->db->prepare(
                'SELECT enabled_at FROM user_mfa_settings WHERE user_id = :user_id FOR UPDATE'
            );
            $stmt->execute(['user_id' => $userId]);
            $row = $stmt->fetch(PDO::FETCH_ASSOC);
            if ($row && !empty($row['enabled_at'])) {
                $this->db->rollBack();
                throw new RuntimeException('Two-factor authentication is already enabled');
            }

            if ($row) {
                $update = $this->db->prepare(
                    'UPDATE user_mfa_settings
                     SET pending_secret_ciphertext = :secret, updated_at = NOW()
                     WHERE user_id = :user_id'
                );
                $update->execute(['secret' => $encryptedSecret, 'user_id' => $userId]);
            } else {
                $insert = $this->db->prepare(
                    'INSERT INTO user_mfa_settings (user_id, pending_secret_ciphertext)
                     VALUES (:user_id, :secret)'
                );
                $insert->execute(['user_id' => $userId, 'secret' => $encryptedSecret]);
            }

            $this->db->commit();
        } catch (Throwable $e) {
            if ($this->db->inTransaction()) {
                $this->db->rollBack();
            }
            throw $e;
        }

        return ['secret' => $secret];
    }

    public function confirmSetup(int $userId, string $code): ?array
    {
        $this->db->beginTransaction();
        try {
            $stmt = $this->db->prepare(
                'SELECT pending_secret_ciphertext, enabled_at
                 FROM user_mfa_settings WHERE user_id = :user_id FOR UPDATE'
            );
            $stmt->execute(['user_id' => $userId]);
            $row = $stmt->fetch(PDO::FETCH_ASSOC);
            if (!$row || empty($row['pending_secret_ciphertext']) || !empty($row['enabled_at'])) {
                $this->db->commit();
                return null;
            }

            $secret = self::decryptSecret((string) $row['pending_secret_ciphertext']);
            $counter = self::verifyTotp($secret, $code);
            if ($counter === null) {
                $this->db->commit();
                return null;
            }

            $codes = self::generateRecoveryCodes();
            $update = $this->db->prepare(
                'UPDATE user_mfa_settings
                 SET secret_ciphertext = pending_secret_ciphertext,
                     pending_secret_ciphertext = NULL,
                     enabled_at = NOW(),
                     last_totp_counter = :counter,
                     updated_at = NOW()
                 WHERE user_id = :user_id'
            );
            $update->execute(['counter' => $counter, 'user_id' => $userId]);
            $this->replaceRecoveryCodes($userId, $codes);

            $enabled = $this->db->prepare(
                'SELECT enabled_at FROM user_mfa_settings WHERE user_id = :user_id'
            );
            $enabled->execute(['user_id' => $userId]);
            $enabledAt = (string) $enabled->fetchColumn();
            $this->db->commit();

            return ['enabled_at' => $enabledAt, 'recovery_codes' => $codes];
        } catch (Throwable $e) {
            if ($this->db->inTransaction()) {
                $this->db->rollBack();
            }
            throw $e;
        }
    }

    public function createLoginChallenge(int $userId): string
    {
        $this->db->exec('DELETE FROM user_mfa_login_challenges WHERE expires_at <= NOW()');
        $token = bin2hex(random_bytes(32));
        $stmt = $this->db->prepare(
            'INSERT INTO user_mfa_login_challenges (challenge_hash, user_id, expires_at)
             VALUES (:challenge_hash, :user_id, DATE_ADD(NOW(), INTERVAL ' . self::CHALLENGE_TTL_SECONDS . ' SECOND))'
        );
        $stmt->execute([
            'challenge_hash' => hash('sha256', $token),
            'user_id' => $userId,
        ]);

        return $token;
    }

    public function completeLoginChallenge(string $token, string $code): ?int
    {
        if (!preg_match('/^[a-f0-9]{64}$/i', $token) || trim($code) === '') {
            return null;
        }

        $challengeHash = hash('sha256', $token);
        $this->db->beginTransaction();
        try {
            $challengeQuery = $this->db->prepare(
                'SELECT user_id, failed_attempts, expires_at > NOW() AS is_valid
                 FROM user_mfa_login_challenges
                 WHERE challenge_hash = :challenge_hash FOR UPDATE'
            );
            $challengeQuery->execute(['challenge_hash' => $challengeHash]);
            $challenge = $challengeQuery->fetch(PDO::FETCH_ASSOC);
            if (!$challenge) {
                $this->db->commit();
                return null;
            }

            $userId = (int) $challenge['user_id'];
            if (empty($challenge['is_valid'])
                || (int) $challenge['failed_attempts'] >= self::MAX_CHALLENGE_ATTEMPTS) {
                $this->deleteChallenge($challengeHash);
                $this->db->commit();
                return null;
            }

            $settings = $this->lockEnabledSettings($userId);
            if ($settings !== null && !empty($settings['is_locked'])) {
                $this->deleteChallenge($challengeHash);
                $this->db->commit();
                return null;
            }
            $valid = $settings !== null && $this->verifyAndConsumeCode($userId, $settings, $code);
            if (!$valid) {
                $recordFailure = $this->db->prepare(
                    'UPDATE user_mfa_settings
                     SET locked_until = CASE
                           WHEN failed_login_attempts + 1 >= 10 THEN DATE_ADD(NOW(), INTERVAL 15 MINUTE)
                           ELSE locked_until
                         END,
                         failed_login_attempts = LEAST(failed_login_attempts + 1, 255),
                         updated_at = NOW()
                     WHERE user_id = :user_id'
                );
                $recordFailure->execute(['user_id' => $userId]);
                $attempts = (int) $challenge['failed_attempts'] + 1;
                if ($attempts >= self::MAX_CHALLENGE_ATTEMPTS) {
                    $this->deleteChallenge($challengeHash);
                } else {
                    $update = $this->db->prepare(
                        'UPDATE user_mfa_login_challenges
                         SET failed_attempts = :attempts
                         WHERE challenge_hash = :challenge_hash'
                    );
                    $update->execute(['attempts' => $attempts, 'challenge_hash' => $challengeHash]);
                }
                $this->db->commit();
                return null;
            }

            $resetFailures = $this->db->prepare(
                'UPDATE user_mfa_settings
                 SET failed_login_attempts = 0, locked_until = NULL, updated_at = NOW()
                 WHERE user_id = :user_id'
            );
            $resetFailures->execute(['user_id' => $userId]);
            $this->deleteChallenge($challengeHash);
            $this->db->commit();
            return $userId;
        } catch (Throwable $e) {
            if ($this->db->inTransaction()) {
                $this->db->rollBack();
            }
            throw $e;
        }
    }

    public function regenerateRecoveryCodes(int $userId, string $code): ?array
    {
        $this->db->beginTransaction();
        try {
            $settings = $this->lockEnabledSettings($userId);
            if ($settings === null || !$this->verifyAndConsumeCode($userId, $settings, $code)) {
                $this->db->commit();
                return null;
            }

            $codes = self::generateRecoveryCodes();
            $this->replaceRecoveryCodes($userId, $codes);
            $this->db->commit();
            return $codes;
        } catch (Throwable $e) {
            if ($this->db->inTransaction()) {
                $this->db->rollBack();
            }
            throw $e;
        }
    }

    public function disable(int $userId, string $code): bool
    {
        $this->db->beginTransaction();
        try {
            $settings = $this->lockEnabledSettings($userId);
            if ($settings === null || !$this->verifyAndConsumeCode($userId, $settings, $code)) {
                $this->db->commit();
                return false;
            }

            $deleteCodes = $this->db->prepare(
                'DELETE FROM user_mfa_recovery_codes WHERE user_id = :user_id'
            );
            $deleteCodes->execute(['user_id' => $userId]);
            $deleteChallenges = $this->db->prepare(
                'DELETE FROM user_mfa_login_challenges WHERE user_id = :user_id'
            );
            $deleteChallenges->execute(['user_id' => $userId]);
            $deleteSettings = $this->db->prepare(
                'DELETE FROM user_mfa_settings WHERE user_id = :user_id'
            );
            $deleteSettings->execute(['user_id' => $userId]);
            $this->db->commit();
            return true;
        } catch (Throwable $e) {
            if ($this->db->inTransaction()) {
                $this->db->rollBack();
            }
            throw $e;
        }
    }

    public static function generateSecret(): string
    {
        return self::base32Encode(random_bytes(20));
    }

    public static function verifyTotp(string $secret, string $code, ?int $unixTime = null): ?int
    {
        if (!preg_match('/^\d{6}$/D', trim($code))) {
            return null;
        }

        $key = self::base32Decode($secret);
        $currentCounter = intdiv($unixTime ?? time(), self::TOTP_PERIOD);
        for ($offset = -1; $offset <= 1; $offset++) {
            $counter = $currentCounter + $offset;
            if ($counter < 0) {
                continue;
            }

            $digest = hash_hmac('sha1', pack('N2', 0, $counter), $key, true);
            $dynamicOffset = ord($digest[19]) & 0x0f;
            $value = unpack('N', substr($digest, $dynamicOffset, 4))[1] & 0x7fffffff;
            $expected = str_pad((string) ($value % (10 ** self::TOTP_DIGITS)), self::TOTP_DIGITS, '0', STR_PAD_LEFT);
            if (hash_equals($expected, trim($code))) {
                return $counter;
            }
        }

        return null;
    }

    public static function generateRecoveryCodes(): array
    {
        $codes = [];
        for ($i = 0; $i < self::RECOVERY_CODE_COUNT; $i++) {
            $raw = strtoupper(bin2hex(random_bytes(8)));
            $codes[] = implode('-', str_split($raw, 4));
        }
        return $codes;
    }

    public static function hashRecoveryCode(string $code): string
    {
        $normalized = self::normalizeRecoveryCode($code);
        if ($normalized === null) {
            throw new RuntimeException('Invalid recovery code format');
        }

        $hash = password_hash($normalized, PASSWORD_DEFAULT);
        if (!is_string($hash)) {
            throw new RuntimeException('Unable to hash recovery code');
        }
        return $hash;
    }

    public static function verifyRecoveryCode(string $code, string $hash): bool
    {
        $normalized = self::normalizeRecoveryCode($code);
        return $normalized !== null && password_verify($normalized, $hash);
    }

    private function lockEnabledSettings(int $userId): ?array
    {
        $stmt = $this->db->prepare(
            'SELECT secret_ciphertext, last_totp_counter,
                    (locked_until IS NOT NULL AND locked_until > NOW()) AS is_locked
             FROM user_mfa_settings
             WHERE user_id = :user_id AND enabled_at IS NOT NULL
             FOR UPDATE'
        );
        $stmt->execute(['user_id' => $userId]);
        return $stmt->fetch(PDO::FETCH_ASSOC) ?: null;
    }

    private function verifyAndConsumeCode(int $userId, array $settings, string $code): bool
    {
        $secret = self::decryptSecret((string) $settings['secret_ciphertext']);
        $counter = self::verifyTotp($secret, $code);
        if ($counter !== null && $counter > (int) ($settings['last_totp_counter'] ?? -1)) {
            $update = $this->db->prepare(
                'UPDATE user_mfa_settings
                 SET last_totp_counter = :counter, updated_at = NOW()
                 WHERE user_id = :user_id'
            );
            $update->execute(['counter' => $counter, 'user_id' => $userId]);
            return true;
        }

        $codes = $this->db->prepare(
            'SELECT recovery_code_id, code_hash
             FROM user_mfa_recovery_codes
             WHERE user_id = :user_id AND used_at IS NULL
             FOR UPDATE'
        );
        $codes->execute(['user_id' => $userId]);
        foreach ($codes->fetchAll(PDO::FETCH_ASSOC) as $recovery) {
            if (!self::verifyRecoveryCode($code, (string) $recovery['code_hash'])) {
                continue;
            }

            $consume = $this->db->prepare(
                'UPDATE user_mfa_recovery_codes
                 SET used_at = NOW()
                 WHERE recovery_code_id = :id AND used_at IS NULL'
            );
            $consume->execute(['id' => (int) $recovery['recovery_code_id']]);
            return $consume->rowCount() === 1;
        }

        return false;
    }

    private function replaceRecoveryCodes(int $userId, array $codes): void
    {
        $delete = $this->db->prepare(
            'DELETE FROM user_mfa_recovery_codes WHERE user_id = :user_id'
        );
        $delete->execute(['user_id' => $userId]);

        $insert = $this->db->prepare(
            'INSERT INTO user_mfa_recovery_codes (user_id, code_hash)
             VALUES (:user_id, :code_hash)'
        );
        foreach ($codes as $code) {
            $insert->execute([
                'user_id' => $userId,
                'code_hash' => self::hashRecoveryCode($code),
            ]);
        }
    }

    private function deleteChallenge(string $challengeHash): void
    {
        $stmt = $this->db->prepare(
            'DELETE FROM user_mfa_login_challenges WHERE challenge_hash = :challenge_hash'
        );
        $stmt->execute(['challenge_hash' => $challengeHash]);
    }

    private static function encryptSecret(string $secret): string
    {
        $iv = random_bytes(12);
        $tag = '';
        $ciphertext = openssl_encrypt(
            $secret,
            'aes-256-gcm',
            self::encryptionKey(),
            OPENSSL_RAW_DATA,
            $iv,
            $tag,
            'lms-mfa-v1',
            16
        );
        if (!is_string($ciphertext) || strlen($tag) !== 16) {
            throw new RuntimeException('Unable to encrypt authenticator secret');
        }

        return 'v1:' . base64_encode($iv . $tag . $ciphertext);
    }

    private static function decryptSecret(string $encrypted): string
    {
        if (!str_starts_with($encrypted, 'v1:')) {
            throw new RuntimeException('Unsupported authenticator secret format');
        }
        $payload = base64_decode(substr($encrypted, 3), true);
        if (!is_string($payload) || strlen($payload) < 29) {
            throw new RuntimeException('Invalid encrypted authenticator secret');
        }

        $iv = substr($payload, 0, 12);
        $tag = substr($payload, 12, 16);
        $ciphertext = substr($payload, 28);
        $secret = openssl_decrypt(
            $ciphertext,
            'aes-256-gcm',
            self::encryptionKey(),
            OPENSSL_RAW_DATA,
            $iv,
            $tag,
            'lms-mfa-v1'
        );
        if (!is_string($secret)) {
            throw new RuntimeException('Unable to decrypt authenticator secret');
        }
        return $secret;
    }

    private static function normalizeRecoveryCode(string $code): ?string
    {
        $normalized = strtoupper((string) preg_replace('/[\s-]+/', '', trim($code)));
        return preg_match('/^[A-F0-9]{16}$/D', $normalized) ? $normalized : null;
    }

    private static function encryptionKey(): string
    {
        $key = $_ENV['MFA_ENCRYPTION_KEY']
            ?? $_SERVER['MFA_ENCRYPTION_KEY']
            ?? getenv('MFA_ENCRYPTION_KEY')
            ?: '';
        $key = is_string($key) ? trim($key) : '';
        if (strlen($key) < 32 || str_contains(strtolower($key), 'replace-with')) {
            throw new RuntimeException('MFA_ENCRYPTION_KEY must be a stable random secret of at least 32 characters');
        }
        return hash_hmac('sha256', 'lms-mfa-secret-encryption-v1', $key, true);
    }

    private static function base32Encode(string $data): string
    {
        $alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
        $buffer = 0;
        $bits = 0;
        $encoded = '';

        for ($i = 0, $length = strlen($data); $i < $length; $i++) {
            $buffer = ($buffer << 8) | ord($data[$i]);
            $bits += 8;
            while ($bits >= 5) {
                $bits -= 5;
                $encoded .= $alphabet[($buffer >> $bits) & 31];
                $buffer &= (1 << $bits) - 1;
            }
        }

        if ($bits > 0) {
            $encoded .= $alphabet[($buffer << (5 - $bits)) & 31];
        }
        return $encoded;
    }

    private static function base32Decode(string $encoded): string
    {
        $encoded = strtoupper(rtrim(str_replace(' ', '', trim($encoded)), '='));
        if ($encoded === '' || !preg_match('/^[A-Z2-7]+$/D', $encoded)) {
            throw new RuntimeException('Invalid authenticator secret');
        }

        $alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
        $buffer = 0;
        $bits = 0;
        $decoded = '';
        for ($i = 0, $length = strlen($encoded); $i < $length; $i++) {
            $buffer = ($buffer << 5) | strpos($alphabet, $encoded[$i]);
            $bits += 5;
            if ($bits >= 8) {
                $bits -= 8;
                $decoded .= chr(($buffer >> $bits) & 255);
                $buffer &= (1 << $bits) - 1;
            }
        }
        return $decoded;
    }
}
