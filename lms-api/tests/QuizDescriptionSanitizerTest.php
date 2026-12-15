<?php

declare(strict_types=1);

use App\Utils\HtmlSanitizer;

test('Quiz description sanitizer preserves safe formatting and strips dangerous content', function () {
    $html = '<p>Hello <strong>world</strong></p>'
        . '<script>alert(1)</script>'
        . '<img src="https://example.com/a.png" onerror="alert(1)" alt="A">'
        . '<a href="javascript:alert(1)" onclick="evil()">bad</a>'
        . '<p style="color:red;position:fixed;background-image:url(https://evil.test/x)">styled</p>';

    $clean = HtmlSanitizer::clean($html);

    assertNotNull($clean);
    assertContains('<strong>world</strong>', $clean);
    assertContains('<img src="https://example.com/a.png"', $clean);
    assertContains('alt="A"', $clean);
    assertContains('style="color: red"', $clean);

    assertFalse(str_contains($clean, '<script'), 'script tags must be removed');
    assertFalse(str_contains($clean, 'onerror'), 'event handler attributes must be removed');
    assertFalse(str_contains($clean, 'javascript:'), 'javascript URLs must be removed');
    assertFalse(str_contains($clean, 'position:fixed'), 'unsafe CSS properties must be removed');
    assertFalse(str_contains($clean, 'url('), 'CSS url() must be removed');
});

test('Quiz description sanitizer allows safe embeds and relative links but blocks unknown iframes', function () {
    $html = '<p><a href="/materials/1" target="_blank">Doc</a></p>'
        . '<iframe src="https://www.youtube.com/embed/abc123" width="560" height="315"></iframe>'
        . '<iframe src="https://evil.example.com/embed/abc123"></iframe>';

    $clean = HtmlSanitizer::clean($html);

    assertNotNull($clean);
    assertContains('href="/materials/1"', $clean);
    assertContains('rel="noopener noreferrer"', $clean);
    assertContains('https://www.youtube.com/embed/abc123', $clean);
    assertFalse(str_contains($clean, 'evil.example.com'), 'non-allowlisted iframe hosts must be removed');
});

test('Quiz description sanitizer treats plain text as text', function () {
    $clean = HtmlSanitizer::clean('2 < 3 & 5 > 4');
    assertSame('2 &lt; 3 &amp; 5 &gt; 4', $clean);
});
