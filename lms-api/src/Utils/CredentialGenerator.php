<?php

namespace App\Utils;

/**
 * Builds the credential values assigned to imported users who did not provide
 * a username, email or password.
 *
 * The formats are fixed by the institution settings and the import spec:
 *   username: firstname.lastname + sequence number (jane.doe1, jane.doe2, ...)
 *   email:    firstnamelastname@school-domain (janedoe@gmail.com)
 *
 * Callers pass a "taken" callback so the generator can skip values that are
 * already in use without the generator itself depending on a repository.
 */
class CredentialGenerator
{
    public const FALLBACK_DOMAIN = 'gmail.com';
    public const FALLBACK_PASSWORD = '12345678';

    /**
     * Normalise a configured school email domain. Values are stored without
     * the leading "@" but the admin form accepts it, so strip it here too.
     */
    public static function normalizeDomain(?string $domain): string
    {
        $value = strtolower(trim((string) $domain));
        $value = ltrim($value, '@');

        if ($value === '') {
            return self::FALLBACK_DOMAIN;
        }

        if (!preg_match('/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/', $value)) {
            return self::FALLBACK_DOMAIN;
        }

        return $value;
    }

    /**
     * The default password is stored in plaintext so it can be assigned, but a
     * value that cannot satisfy the 8-character minimum is unusable.
     */
    public static function defaultPassword(?string $password): string
    {
        $value = trim((string) $password);
        return strlen($value) >= 8 ? $value : self::FALLBACK_PASSWORD;
    }

    /**
     * Lowercase ASCII slug used for both the username and email local part.
     */
    public static function slug(string $value): string
    {
        $value = trim($value);
        if ($value === '') {
            return '';
        }

        if (function_exists('iconv')) {
            $converted = @iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $value);
            if (is_string($converted) && $converted !== '') {
                $value = $converted;
            }
        }

        $value = strtolower($value);
        $value = preg_replace('/[^a-z0-9]+/', '', $value);

        return is_string($value) ? $value : '';
    }

    public static function usernameBase(string $firstName, string $lastName): string
    {
        $first = self::slug($firstName);
        $last = self::slug($lastName);

        if ($first === '' && $last === '') {
            return 'user';
        }
        if ($first === '') {
            return $last;
        }
        if ($last === '') {
            return $first;
        }

        return $first . '.' . $last;
    }

    public static function emailBase(string $firstName, string $lastName): string
    {
        $base = self::slug($firstName) . self::slug($lastName);
        return $base === '' ? 'user' : $base;
    }

    /**
     * Usernames are always numbered so the first generated value for
     * "Jane Doe" is jane.doe1.
     */
    public static function generateUsername(string $firstName, string $lastName, callable $isTaken): string
    {
        $base = self::usernameBase($firstName, $lastName);
        $sequence = 1;

        do {
            $candidate = $base . $sequence;
            $sequence++;
        } while ($isTaken($candidate) && $sequence <= 100000);

        return $candidate;
    }

    /**
     * Emails use the unnumbered format first and only gain a sequence suffix
     * when the address is already taken.
     */
    public static function generateEmail(string $firstName, string $lastName, ?string $domain, callable $isTaken): string
    {
        $domain = self::normalizeDomain($domain);
        $base = self::emailBase($firstName, $lastName);

        $candidate = $base . '@' . $domain;
        if (!$isTaken($candidate)) {
            return $candidate;
        }

        for ($sequence = 1; $sequence <= 100000; $sequence++) {
            $candidate = $base . $sequence . '@' . $domain;
            if (!$isTaken($candidate)) {
                return $candidate;
            }
        }

        return $base . '.' . bin2hex(random_bytes(3)) . '@' . $domain;
    }
}
