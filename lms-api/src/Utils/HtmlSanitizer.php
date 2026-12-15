<?php

namespace App\Utils;

/**
 * Allowlist HTML sanitizer for rich-text fields that are rendered back to
 * students (quiz descriptions).
 *
 * The editor is intentionally lightweight, so the server is the authoritative
 * boundary: anything that reaches the database has already passed through this
 * class. The client-side mirror in assets/js/sanitize.js exists only to protect
 * against legacy/plain records and is not trusted for safety.
 */
class HtmlSanitizer
{
    private const ALLOWED_TAGS = [
        'p', 'br', 'div', 'span',
        'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del', 'ins', 'sub', 'sup',
        'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
        'ul', 'ol', 'li',
        'blockquote', 'pre', 'code', 'hr',
        'a', 'img', 'video', 'audio', 'source',
        'figure', 'figcaption',
        'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
    ];

    /**
     * Tags whose contents are removed outright rather than unwrapped.
     */
    private const DROP_TAGS = [
        'script', 'style', 'object', 'embed', 'form', 'input', 'button',
        'select', 'option', 'textarea', 'meta', 'link', 'base', 'title',
        'svg', 'math', 'template', 'noscript', 'frame', 'frameset', 'applet',
        'canvas',
    ];

    /**
     * Attributes that are safe on any allowed element.
     */
    private const GLOBAL_ATTRS = ['style', 'title', 'dir', 'lang'];

    private const TAG_ATTRS = [
        'a' => ['href', 'target', 'rel'],
        'img' => ['src', 'alt', 'width', 'height'],
        'video' => ['src', 'controls', 'poster', 'width', 'height', 'preload', 'loop', 'muted', 'playsinline'],
        'audio' => ['src', 'controls', 'preload', 'loop', 'muted'],
        'source' => ['src', 'type', 'media'],
        'iframe' => ['src', 'width', 'height', 'allowfullscreen', 'frameborder', 'title', 'allow'],
        'table' => ['border', 'cellpadding', 'cellspacing', 'width'],
        'th' => ['colspan', 'rowspan', 'width', 'height', 'align', 'valign', 'scope'],
        'td' => ['colspan', 'rowspan', 'width', 'height', 'align', 'valign'],
        'ol' => ['start', 'type'],
        'li' => ['value'],
    ];

    private const URL_ATTRS = ['href', 'src', 'poster'];

    private const ALLOWED_STYLE_PROPS = [
        'color', 'background-color',
        'text-align', 'font-weight', 'font-style', 'text-decoration',
        'font-family', 'font-size', 'line-height',
        'list-style-type', 'vertical-align', 'white-space',
        'margin', 'margin-left', 'margin-right', 'margin-top', 'margin-bottom',
        'padding', 'padding-left', 'padding-right', 'padding-top', 'padding-bottom',
        'border', 'border-collapse', 'border-color', 'border-style', 'border-width',
        'width', 'height', 'max-width', 'min-width',
    ];

    private const IFRAME_HOSTS = [
        'youtube.com',
        'youtube-nocookie.com',
        'youtu.be',
        'vimeo.com',
    ];

    public static function clean(?string $html): ?string
    {
        if ($html === null) {
            return null;
        }

        $html = trim($html);
        if ($html === '') {
            return null;
        }

        // Plain text records from before the editor do not need a DOM pass.
        if (strpos($html, '<') === false) {
            return htmlspecialchars($html, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
        }

        $doc = new \DOMDocument('1.0', 'UTF-8');
        $previous = libxml_use_internal_errors(true);
        $loaded = $doc->loadHTML(
            '<?xml encoding="UTF-8"><div id="lms-sanitizer-root">' . $html . '</div>',
            LIBXML_HTML_NOIMPLIED | LIBXML_HTML_NODEFDTD
        );
        libxml_clear_errors();
        libxml_use_internal_errors($previous);

        if (!$loaded) {
            return htmlspecialchars($html, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
        }

        $root = null;
        foreach ($doc->getElementsByTagName('div') as $candidate) {
            if ($candidate->getAttribute('id') === 'lms-sanitizer-root') {
                $root = $candidate;
                break;
            }
        }

        if (!$root) {
            return htmlspecialchars($html, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
        }

        self::sanitizeChildren($root);

        $output = '';
        foreach ($root->childNodes as $child) {
            $output .= $doc->saveHTML($child);
        }

        $output = trim($output);
        return $output === '' ? null : $output;
    }

    private static function sanitizeChildren(\DOMNode $parent): void
    {
        $children = [];
        foreach ($parent->childNodes as $child) {
            $children[] = $child;
        }

        foreach ($children as $child) {
            if ($child instanceof \DOMComment) {
                $parent->removeChild($child);
                continue;
            }

            if (!($child instanceof \DOMElement)) {
                continue;
            }

            $tag = strtolower($child->tagName);

            if (in_array($tag, self::DROP_TAGS, true)) {
                $parent->removeChild($child);
                continue;
            }

            if ($tag === 'iframe' && !self::isAllowedIframe($child->getAttribute('src'))) {
                $parent->removeChild($child);
                continue;
            }

            if (!in_array($tag, self::ALLOWED_TAGS, true) && $tag !== 'iframe') {
                // Unknown wrappers (Word spans, font tags, etc.) are unwrapped
                // so their text and allowed descendants survive.
                self::sanitizeChildren($child);
                while ($child->firstChild) {
                    $parent->insertBefore($child->firstChild, $child);
                }
                $parent->removeChild($child);
                continue;
            }

            self::sanitizeAttributes($child, $tag);
            self::sanitizeChildren($child);
        }
    }

    private static function sanitizeAttributes(\DOMElement $element, string $tag): void
    {
        $allowed = array_merge(self::GLOBAL_ATTRS, self::TAG_ATTRS[$tag] ?? []);

        $attributes = [];
        foreach ($element->attributes as $attribute) {
            $attributes[] = $attribute->nodeName;
        }

        foreach ($attributes as $name) {
            $lower = strtolower($name);

            if (!in_array($lower, $allowed, true)) {
                $element->removeAttribute($name);
                continue;
            }

            $value = $element->getAttribute($name);

            if (in_array($lower, self::URL_ATTRS, true) && !self::isSafeUrl($value)) {
                $element->removeAttribute($name);
                continue;
            }

            if ($lower === 'style') {
                $clean = self::cleanStyle($value);
                if ($clean === '') {
                    $element->removeAttribute($name);
                } else {
                    $element->setAttribute('style', $clean);
                }
            }
        }

        if ($tag === 'a') {
            $href = $element->getAttribute('href');
            if ($href === '') {
                $element->removeAttribute('href');
            }

            $target = strtolower($element->getAttribute('target'));
            if ($target !== '' && $target !== '_blank') {
                $element->removeAttribute('target');
            }
            if ($element->getAttribute('target') === '_blank') {
                $element->setAttribute('rel', 'noopener noreferrer');
            }
        }

        if ($tag === 'img' && $element->getAttribute('alt') === '') {
            $element->setAttribute('alt', '');
        }
    }

    private static function cleanStyle(string $style): string
    {
        $declarations = explode(';', $style);
        $kept = [];

        foreach ($declarations as $declaration) {
            if (strpos($declaration, ':') === false) {
                continue;
            }

            [$property, $value] = explode(':', $declaration, 2);
            $property = strtolower(trim($property));
            $value = trim($value);

            if ($value === '' || !in_array($property, self::ALLOWED_STYLE_PROPS, true)) {
                continue;
            }

            $probe = strtolower($value);
            if (
                strpos($probe, 'url(') !== false
                || strpos($probe, 'expression') !== false
                || strpos($probe, 'javascript:') !== false
                || strpos($probe, '@import') !== false
                || strpos($probe, 'behavior') !== false
                || strpos($probe, '-moz-binding') !== false
            ) {
                continue;
            }

            $kept[] = $property . ': ' . $value;
        }

        return implode('; ', $kept);
    }

    private static function isSafeUrl(string $url): bool
    {
        $url = trim($url);
        if ($url === '') {
            return false;
        }

        // Relative URLs, fragments and protocol-relative URLs are fine.
        if (preg_match('#^(https?:)?//#i', $url)) {
            return (bool) filter_var($url, FILTER_VALIDATE_URL)
                || preg_match('#^//[a-z0-9.-]+#i', $url);
        }
        if (preg_match('#^[a-z][a-z0-9+.-]*:#i', $url)) {
            return (bool) preg_match('#^(https?|mailto|tel):#i', $url);
        }

        return (bool) preg_match('#^(/|\#|\?|\.{0,2}/|[a-z0-9_\-])#i', $url);
    }

    private static function isAllowedIframe(string $src): bool
    {
        $src = trim($src);
        if ($src === '') {
            return false;
        }

        if (strpos($src, '//') === 0) {
            $src = 'https:' . $src;
        }

        $host = parse_url($src, PHP_URL_HOST);
        if (!is_string($host) || $host === '') {
            return false;
        }

        $host = strtolower($host);
        foreach (self::IFRAME_HOSTS as $allowed) {
            if ($host === $allowed || substr($host, -strlen('.' . $allowed)) === '.' . $allowed) {
                return true;
            }
        }

        return false;
    }
}
