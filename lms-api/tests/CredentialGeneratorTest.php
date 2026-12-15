<?php

declare(strict_types=1);

use App\Utils\CredentialGenerator;

test('Credential generator normalizes domains and default password', function () {
    assertSame('gmail.com', CredentialGenerator::normalizeDomain(null));
    assertSame('gmail.com', CredentialGenerator::normalizeDomain(''));
    assertSame('school.edu.gh', CredentialGenerator::normalizeDomain('@School.Edu.GH'));
    assertSame('gmail.com', CredentialGenerator::normalizeDomain('not a domain'));

    assertSame('12345678', CredentialGenerator::defaultPassword(null));
    assertSame('12345678', CredentialGenerator::defaultPassword('short'));
    assertSame('StrongPass123', CredentialGenerator::defaultPassword(' StrongPass123 '));
});

test('Credential generator builds numbered usernames and school-domain emails', function () {
    $takenUsernames = ['jane.doe1' => true, 'jane.doe2' => true];
    $username = CredentialGenerator::generateUsername('Jane', 'Doe', function (string $candidate) use ($takenUsernames): bool {
        return isset($takenUsernames[$candidate]);
    });
    assertSame('jane.doe3', $username);

    $takenEmails = ['janedoe@gmail.com' => true];
    $email = CredentialGenerator::generateEmail('Jane', 'Doe', '@gmail.com', function (string $candidate) use ($takenEmails): bool {
        return isset($takenEmails[$candidate]);
    });
    assertSame('janedoe1@gmail.com', $email);

    $email2 = CredentialGenerator::generateEmail('Jane', 'Doe', 'school.edu', function (): bool {
        return false;
    });
    assertSame('janedoe@school.edu', $email2);
});

test('Credential generator falls back safely when name is missing', function () {
    $username = CredentialGenerator::generateUsername('', '', function (): bool {
        return false;
    });
    assertSame('user1', $username);

    $email = CredentialGenerator::generateEmail('', '', '', function (): bool {
        return false;
    });
    assertSame('user@gmail.com', $email);
});
