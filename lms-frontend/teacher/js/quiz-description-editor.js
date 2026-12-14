/**
 * Lightweight rich-text editor for the quiz description.
 *
 * No external library: the LAN-only deployment cannot rely on a CDN, and the
 * server (App\Utils\HtmlSanitizer) is the authoritative HTML boundary. This
 * module provides the toolbar, Word-friendly paste handling, image/video
 * uploads and keeps the hidden #quizDescription textarea in sync so the
 * existing quiz save path continues to work unchanged.
 */
(function () {
  'use strict';

  const state = {
    editor: null,
    textarea: null,
    imageInput: null,
    videoInput: null,
    savedRange: null
  };

  function escapeAttr(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitize(html) {
    if (window.LMSSanitize && typeof window.LMSSanitize.html === 'function') {
      return window.LMSSanitize.html(html);
    }
    return String(html || '');
  }

  function syncHiddenField() {
    if (state.editor && state.textarea) {
      state.textarea.value = state.editor.innerHTML;
    }
  }

  function saveSelection() {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) {
      state.savedRange = null;
      return;
    }
    const range = selection.getRangeAt(0);
    if (state.editor && state.editor.contains(range.commonAncestorContainer)) {
      state.savedRange = range.cloneRange();
    }
  }

  function restoreSelection() {
    if (!state.editor) return;
    state.editor.focus();
    const selection = window.getSelection();
    if (!selection) return;
    selection.removeAllRanges();
    if (state.savedRange) {
      selection.addRange(state.savedRange);
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(state.editor);
    range.collapse(false);
    selection.addRange(range);
  }

  function insertHtml(html) {
    restoreSelection();
    let inserted = false;
    try {
      inserted = document.execCommand('insertHTML', false, html);
    } catch (_) {
      inserted = false;
    }

    if (!inserted && state.editor) {
      const fragment = document.createRange();
      fragment.selectNodeContents(state.editor);
      fragment.collapse(false);
      fragment.insertNode(document.createRange().createContextualFragment(html));
    }

    syncHiddenField();
    saveSelection();
  }

  function runCommand(command, value) {
    if (!state.editor) return;
    restoreSelection();
    try {
      document.execCommand(command, false, value == null ? undefined : value);
    } catch (_) {
      // Ignore unsupported commands; the content remains editable.
    }
    syncHiddenField();
    saveSelection();
    state.editor.focus();
  }

  function toEmbedUrl(rawUrl) {
    const url = String(rawUrl || '').trim();
    if (!url) return '';

    let match = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/i);
    if (match) {
      return 'https://www.youtube.com/embed/' + match[1];
    }

    match = url.match(/vimeo\.com\/(?:video\/)?(\d+)/i);
    if (match) {
      return 'https://player.vimeo.com/video/' + match[1];
    }

    return '';
  }

  async function uploadAndInsert(file, kind) {
    if (!file) return;

    const isImage = kind === 'image';
    const maxBytes = isImage ? 10 * 1024 * 1024 : 100 * 1024 * 1024;
    if (file.size > maxBytes) {
      window.alert(isImage ? 'Image must be 10MB or smaller.' : 'Video must be 100MB or smaller.');
      return;
    }

    if (typeof API === 'undefined' || typeof API.upload !== 'function' || typeof API_ENDPOINTS === 'undefined') {
      window.alert('Upload is not available on this page.');
      return;
    }

    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('category', 'quizzes');

      const response = await API.upload(API_ENDPOINTS.FILE_UPLOAD, formData);
      const url = response && response.data ? response.data.url : '';
      if (!response || !response.success || !url) {
        throw new Error((response && response.message) || 'Upload failed');
      }

      if (isImage) {
        insertHtml('<img src="' + escapeAttr(url) + '" alt="' + escapeAttr(file.name || '') + '">');
      } else {
        insertHtml('<video controls src="' + escapeAttr(url) + '"></video><p><br></p>');
      }
    } catch (error) {
      window.alert(error && error.message ? error.message : 'Upload failed.');
    }
  }

  function handleLink() {
    saveSelection();
    const url = window.prompt('Link URL (https://, mailto: or /path)', 'https://');
    if (!url) return;

    const value = String(url).trim();
    if (!/^(https?:|mailto:|tel:|\/|#)/i.test(value)) {
      window.alert('Use an https://, mailto:, tel:, absolute path or #fragment link.');
      return;
    }

    const selection = window.getSelection();
    const collapsed = !selection || selection.rangeCount === 0 || selection.isCollapsed;

    if (collapsed) {
      insertHtml('<a href="' + escapeAttr(value) + '">' + escapeAttr(value) + '</a>');
      return;
    }

    restoreSelection();
    try {
      document.execCommand('createLink', false, value);
    } catch (_) {
      // Ignore.
    }
    syncHiddenField();
  }

  function handleEmbed() {
    saveSelection();
    const url = window.prompt('YouTube or Vimeo URL');
    if (!url) return;

    const embedUrl = toEmbedUrl(url);
    if (!embedUrl) {
      window.alert('Only YouTube and Vimeo links can be embedded.');
      return;
    }

    insertHtml(
      '<iframe src="' + escapeAttr(embedUrl) + '" width="560" height="315" '
      + 'frameborder="0" allowfullscreen title="Embedded video"></iframe><p><br></p>'
    );
  }

  function handleToolbarClick(event) {
    const button = event.target.closest('[data-rte]');
    if (!button || !state.editor) return;

    const action = String(button.dataset.rte || '');

    if (action === 'link') {
      handleLink();
      return;
    }
    if (action === 'embed') {
      handleEmbed();
      return;
    }
    if (action === 'image') {
      saveSelection();
      if (state.imageInput) state.imageInput.click();
      return;
    }
    if (action === 'video') {
      saveSelection();
      if (state.videoInput) state.videoInput.click();
      return;
    }
    if (action === 'block') {
      runCommand('formatBlock', '<' + String(button.dataset.block || 'p') + '>');
      return;
    }
    if (action === 'clear') {
      runCommand('removeFormat');
      runCommand('formatBlock', '<p>');
      return;
    }

    runCommand(action);
  }

  function handlePaste(event) {
    if (!state.editor) return;

    const clipboard = event.clipboardData;
    if (!clipboard) return;

    event.preventDefault();
    saveSelection();

    const html = clipboard.getData('text/html');
    if (html) {
      insertHtml(sanitize(html));
      return;
    }

    const text = clipboard.getData('text/plain');
    if (text) {
      insertHtml(escapeAttr(text).replace(/\r?\n/g, '<br>'));
    }
  }

  function handleInput() {
    syncHiddenField();
  }

  function bind() {
    const editor = document.getElementById('quizDescriptionEditor');
    if (!editor) return;

    if (editor.dataset.rteBound === '1') return;
    editor.dataset.rteBound = '1';

    state.editor = editor;
    state.textarea = document.getElementById('quizDescription');
    state.imageInput = document.getElementById('quizDescriptionImageInput');
    state.videoInput = document.getElementById('quizDescriptionVideoInput');

    const wrapper = editor.closest('.tq-rte');
    if (wrapper) {
      wrapper.querySelectorAll('[data-rte]').forEach((button) => {
        // mousedown + preventDefault keeps the caret inside the editor when a
        // toolbar button is pressed.
        button.addEventListener('mousedown', (event) => event.preventDefault());
        button.addEventListener('click', handleToolbarClick);
      });
    }

    editor.addEventListener('input', handleInput);
    editor.addEventListener('blur', syncHiddenField);
    editor.addEventListener('paste', handlePaste);

    if (state.imageInput) {
      state.imageInput.addEventListener('change', () => {
        const file = state.imageInput.files && state.imageInput.files[0];
        uploadAndInsert(file, 'image').finally(() => {
          state.imageInput.value = '';
        });
      });
    }

    if (state.videoInput) {
      state.videoInput.addEventListener('change', () => {
        const file = state.videoInput.files && state.videoInput.files[0];
        uploadAndInsert(file, 'video').finally(() => {
          state.videoInput.value = '';
        });
      });
    }

    try {
      document.execCommand('defaultParagraphSeparator', false, 'p');
    } catch (_) {
      // Older browsers.
    }

    if (state.textarea && state.textarea.value) {
      setHtml(state.textarea.value);
    }
  }

  function setHtml(html) {
    const safe = sanitize(html || '');
    if (state.editor) {
      state.editor.innerHTML = safe;
    }
    if (state.textarea) {
      state.textarea.value = safe;
    }
  }

  function getHtml() {
    if (!state.editor) {
      return state.textarea ? String(state.textarea.value || '') : '';
    }

    const raw = state.editor.innerHTML;
    const hasMedia = Boolean(state.editor.querySelector('img, video, iframe, hr, table'));
    const text = String(state.editor.textContent || '').replace(/\u200b/g, '').trim();
    if (!text && !hasMedia) {
      return '';
    }

    return sanitize(raw);
  }

  function getText() {
    if (!state.editor) {
      return state.textarea ? String(state.textarea.value || '') : '';
    }
    return String(state.editor.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function init() {
    bind();
  }

  window.QuizDescriptionEditor = {
    init: init,
    setHtml: setHtml,
    getHtml: getHtml,
    getText: getText
  };

  document.addEventListener('DOMContentLoaded', init);
  document.addEventListener('page:loaded', init);
})();
