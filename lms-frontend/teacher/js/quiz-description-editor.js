/**
 * Quiz description editor (TinyMCE adapter).
 * Keeps the same public API so quiz create/edit code stays unchanged.
 * Server-side sanitizer remains the authoritative HTML boundary.
 */
(function () {
  'use strict';

  var EDITOR_ID = 'quizDescription';
  var state = {
    editor: null,
    ready: false,
    pendingHtml: null
  };

  function getBaseUrl() {
    try {
      // dashboard.html loads this script from ./js/, vendor is at ../assets/vendor/tinymce
      return new URL('../assets/vendor/tinymce', window.location.href).href.replace(/\/$/, '');
    } catch (_) {
      return '../assets/vendor/tinymce';
    }
  }

  function sanitize(html) {
    if (window.LMSSanitize && typeof window.LMSSanitize.html === 'function') {
      return window.LMSSanitize.html(html);
    }
    return String(html || '');
  }

  function getTextarea() {
    return document.getElementById(EDITOR_ID);
  }

  function syncTextarea() {
    var textarea = getTextarea();
    if (!textarea) return;
    if (state.editor) {
      textarea.value = state.editor.getContent();
    }
  }

  function uploadFile(file, directory) {
    if (typeof API === 'undefined' || typeof API.upload !== 'function' || typeof API_ENDPOINTS === 'undefined') {
      return Promise.reject(new Error('Upload is not available on this page.'));
    }
    var formData = new FormData();
    formData.append('file', file);
    formData.append('directory', directory);
    return API.upload(API_ENDPOINTS.FILE_UPLOAD, formData).then(function (response) {
      var url = response && response.data && response.data.url;
      if (!url) throw new Error((response && response.message) || 'Upload failed');
      return url;
    });
  }

  function ensureInit() {
    var textarea = getTextarea();
    if (!textarea || typeof tinymce === 'undefined') return;

    // Clean up stale editor instance after SPA page replacement.
    if (state.editor) {
      var existingEl = state.editor.getElement && state.editor.getElement();
      if (existingEl && document.body.contains(existingEl)) {
        return;
      }
      try { state.editor.remove(); } catch (_) {}
      state.editor = null;
      state.ready = false;
    }

    if (textarea.dataset.tinymceInit === '1') return;
    textarea.dataset.tinymceInit = '1';

    tinymce.init({
      selector: '#' + EDITOR_ID,
      base_url: getBaseUrl(),
      suffix: '.min',
      menubar: false,
      branding: false,
      promotion: false,
      height: 320,
      min_height: 220,
      resize: true,
      plugins: 'lists link image media table code autoresize fullscreen directionality',
      toolbar: 'undo redo | blocks | bold italic underline strikethrough | bullist numlist | alignleft aligncenter alignright | link image media table | removeformat code fullscreen',
      block_formats: 'Paragraph=p; Heading 2=h2; Heading 3=h3; Heading 4=h4; Blockquote=blockquote; Preformatted=pre',
      default_link_target: '_blank',
      link_default_protocol: 'https',
      convert_urls: false,
      relative_urls: false,
      remove_script_host: false,
      paste_data_images: false,
      automatic_uploads: true,
      images_upload_handler: function (blobInfo) {
        var file = blobInfo.blob();
        var name = blobInfo.filename ? blobInfo.filename() : ('image-' + Date.now());
        try { file = new File([file], name, { type: file.type || 'image/png' }); } catch (_) {}
        return uploadFile(file, 'quiz_descriptions/images');
      },
      file_picker_types: 'image media',
      file_picker_callback: function (callback, _value, meta) {
        var input = document.createElement('input');
        input.type = 'file';
        input.accept = meta.filetype === 'image' ? 'image/*' : 'video/*';
        input.onchange = function () {
          var file = input.files && input.files[0];
          if (!file) return;
          var dir = meta.filetype === 'image' ? 'quiz_descriptions/images' : 'quiz_descriptions/videos';
          uploadFile(file, dir).then(function (url) {
            if (meta.filetype === 'image') {
              callback(url, { alt: file.name || '' });
            } else {
              callback(url, { title: file.name || '' });
            }
          }).catch(function (err) {
            if (window.showAlertModal) { window.showAlertModal(err && err.message ? err.message : 'Upload failed.', 'Upload Failed'); }
          });
        };
        input.click();
      },
      setup: function (editor) {
        state.editor = editor;
        editor.on('init', function () {
          state.ready = true;
          if (state.pendingHtml !== null) {
            var pending = state.pendingHtml;
            state.pendingHtml = null;
            setHtml(pending);
          } else {
            var textarea = getTextarea();
            if (textarea && textarea.value) {
              editor.setContent(sanitize(textarea.value));
            }
          }
        });
        editor.on('Change Undo Redo Input Blur', function () {
          syncTextarea();
        });
      }
    }).catch(function (err) {
      console.warn('TinyMCE init failed:', err);
      // Fallback: leave textarea usable.
      var textarea = getTextarea();
      if (textarea) {
        textarea.style.display = '';
        textarea.dataset.tinymceInit = '';
      }
      state.editor = null;
      state.ready = false;
    });
  }

  function setHtml(html) {
    var safe = sanitize(html || '');
    var textarea = getTextarea();
    if (textarea) textarea.value = safe;

    if (state.editor && state.ready) {
      state.editor.setContent(safe);
      syncTextarea();
      return;
    }
    state.pendingHtml = safe;
    ensureInit();
  }

  function getHtml() {
    var editor = state.editor;
    var textarea = getTextarea();

    if (editor && state.ready) {
      var raw = editor.getContent();
      var text = String(editor.getContent({ format: 'text' }) || '').replace(/\u200b/g, '').trim();
      var hasMedia = /<(img|video|iframe|table|hr|audio)\b/i.test(raw || '');
      if (!text && !hasMedia) return '';
      return sanitize(raw);
    }

    return textarea ? String(textarea.value || '') : '';
  }

  function getText() {
    var editor = state.editor;
    if (editor && state.ready) {
      return String(editor.getContent({ format: 'text' }) || '').replace(/\s+/g, ' ').trim();
    }
    var textarea = getTextarea();
    return textarea ? String(textarea.value || '').replace(/\s+/g, ' ').trim() : '';
  }

  function init() {
    // TinyMCE may be loaded after DOMContentLoaded on fragment loads.
    ensureInit();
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
