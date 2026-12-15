/**
 * Client-side mirror of App\Utils\HtmlSanitizer.
 *
 * Quiz descriptions are stored as HTML and rendered back with innerHTML. The
 * server is authoritative, but this protects the UI from records saved before
 * the sanitizer existed (or by a future bug). It is deliberately conservative:
 * anything not on the allowlist is unwrapped or removed.
 */
(function () {
  'use strict';

  const ALLOWED_TAGS = new Set([
    'p', 'br', 'div', 'span',
    'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del', 'ins', 'sub', 'sup',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'ul', 'ol', 'li',
    'blockquote', 'pre', 'code', 'hr',
    'a', 'img', 'video', 'audio', 'source',
    'figure', 'figcaption',
    'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
    'iframe'
  ]);

  const DROP_TAGS = new Set([
    'script', 'style', 'object', 'embed', 'form', 'input', 'button',
    'select', 'option', 'textarea', 'meta', 'link', 'base', 'title',
    'svg', 'math', 'template', 'noscript', 'frame', 'frameset', 'applet',
    'canvas'
  ]);

  const GLOBAL_ATTRS = ['style', 'title', 'dir', 'lang'];

  const TAG_ATTRS = {
    a: ['href', 'target', 'rel'],
    img: ['src', 'alt', 'width', 'height'],
    video: ['src', 'controls', 'poster', 'width', 'height', 'preload', 'loop', 'muted', 'playsinline'],
    audio: ['src', 'controls', 'preload', 'loop', 'muted'],
    source: ['src', 'type', 'media'],
    iframe: ['src', 'width', 'height', 'allowfullscreen', 'frameborder', 'title', 'allow'],
    table: ['border', 'cellpadding', 'cellspacing', 'width'],
    th: ['colspan', 'rowspan', 'width', 'height', 'align', 'valign', 'scope'],
    td: ['colspan', 'rowspan', 'width', 'height', 'align', 'valign'],
    ol: ['start', 'type'],
    li: ['value']
  };

  const URL_ATTRS = new Set(['href', 'src', 'poster']);

  const STYLE_PROPS = new Set([
    'color', 'background-color',
    'text-align', 'font-weight', 'font-style', 'text-decoration',
    'font-family', 'font-size', 'line-height',
    'list-style-type', 'vertical-align', 'white-space',
    'margin', 'margin-left', 'margin-right', 'margin-top', 'margin-bottom',
    'padding', 'padding-left', 'padding-right', 'padding-top', 'padding-bottom',
    'border', 'border-collapse', 'border-color', 'border-style', 'border-width',
    'width', 'height', 'max-width', 'min-width'
  ]);

  const IFRAME_HOSTS = ['youtube.com', 'youtube-nocookie.com', 'youtu.be', 'vimeo.com'];

  function isSafeUrl(url) {
    const value = String(url || '').trim();
    if (!value) return false;

    if (/^(https?:)?\/\//i.test(value)) {
      try {
        const parsed = new URL(value, window.location.origin);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch (_) {
        return false;
      }
    }

    if (/^[a-z][a-z0-9+.-]*:/i.test(value)) {
      return /^(https?|mailto|tel):/i.test(value);
    }

    return /^(\/|#|\?|\.{0,2}\/|[a-z0-9_-])/i.test(value);
  }

  function isAllowedIframe(src) {
    const value = String(src || '').trim();
    if (!value) return false;
    try {
      const parsed = new URL(value, window.location.origin);
      const host = parsed.hostname.toLowerCase();
      return IFRAME_HOSTS.some((allowed) => host === allowed || host.endsWith('.' + allowed));
    } catch (_) {
      return false;
    }
  }

  function cleanStyle(value) {
    const kept = [];
    String(value || '').split(';').forEach((declaration) => {
      if (declaration.indexOf(':') === -1) return;
      const index = declaration.indexOf(':');
      const prop = declaration.slice(0, index).trim().toLowerCase();
      const val = declaration.slice(index + 1).trim();
      if (!val || !STYLE_PROPS.has(prop)) return;
      const probe = val.toLowerCase();
      if (/url\(|expression|javascript:|@import|behavior|-moz-binding/.test(probe)) return;
      kept.push(prop + ': ' + val);
    });
    return kept.join('; ');
  }

  function sanitizeElement(el) {
    const tag = el.tagName.toLowerCase();

    if (tag === 'iframe' && !isAllowedIframe(el.getAttribute('src'))) {
      el.remove();
      return;
    }

    const allowed = new Set(GLOBAL_ATTRS.concat(TAG_ATTRS[tag] || []));
    Array.from(el.attributes).forEach((attr) => {
      const name = attr.name.toLowerCase();
      if (!allowed.has(name)) {
        el.removeAttribute(attr.name);
        return;
      }
      if (URL_ATTRS.has(name) && !isSafeUrl(attr.value)) {
        el.removeAttribute(attr.name);
        return;
      }
      if (name === 'style') {
        const clean = cleanStyle(attr.value);
        if (clean) el.setAttribute('style', clean);
        else el.removeAttribute('style');
      }
    });

    if (tag === 'a') {
      if (!el.getAttribute('href')) el.removeAttribute('href');
      const target = String(el.getAttribute('target') || '').toLowerCase();
      if (target && target !== '_blank') el.removeAttribute('target');
      if (el.getAttribute('target') === '_blank') el.setAttribute('rel', 'noopener noreferrer');
    }

    if (tag === 'img' && !el.hasAttribute('alt')) {
      el.setAttribute('alt', '');
    }
  }

  function sanitizeChildren(parent) {
    Array.from(parent.childNodes).forEach((node) => {
      if (node.nodeType === Node.COMMENT_NODE) {
        node.remove();
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;

      const tag = node.tagName.toLowerCase();

      if (DROP_TAGS.has(tag)) {
        node.remove();
        return;
      }

      if (tag === 'iframe') {
        if (!isAllowedIframe(node.getAttribute('src'))) {
          node.remove();
          return;
        }
        sanitizeElement(node);
        return;
      }

      if (!ALLOWED_TAGS.has(tag)) {
        sanitizeChildren(node);
        while (node.firstChild) {
          parent.insertBefore(node.firstChild, node);
        }
        node.remove();
        return;
      }

      sanitizeElement(node);
      sanitizeChildren(node);
    });
  }

  function sanitizeHtml(html) {
    if (html == null) return '';
    const value = String(html);
    if (value.indexOf('<') === -1) return value;

    const template = document.createElement('template');
    template.innerHTML = value;
    sanitizeChildren(template.content);

    const container = document.createElement('div');
    container.appendChild(template.content);
    return container.innerHTML;
  }

  function htmlToText(html) {
    if (html == null) return '';
    const template = document.createElement('template');
    template.innerHTML = String(html);
    return String(template.content.textContent || '').replace(/\s+/g, ' ').trim();
  }

  window.LMSSanitize = {
    html: sanitizeHtml,
    text: htmlToText
  };
})();
