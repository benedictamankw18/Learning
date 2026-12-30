<?php

namespace App\Utils;

use DateTimeImmutable;

class SubscriptionDate
{
    public static function isExpired(?string $expiresAt, ?DateTimeImmutable $today = null): bool
    {
        if ($expiresAt === null || trim($expiresAt) === '') {
            return false;
        }

        $date = substr(trim($expiresAt), 0, 10);
        $parsedDate = DateTimeImmutable::createFromFormat('!Y-m-d', $date);
        if ($parsedDate === false || $parsedDate->format('Y-m-d') !== $date) {
            return true;
        }

        $today = $today ?? new DateTimeImmutable('today');
        return $date <= $today->format('Y-m-d');
    }
}
