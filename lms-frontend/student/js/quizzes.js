// fixerMarker: 2026-11-22 quiz-share-export-results-bank-picker
// fixerMarker: 2026-11-23 quiz-timer-autosubmit-fix
// fixerMarker: 2026-11-23 truefalse-result-answer-label
// fixerMarker: 2026-12-15 quiz-pre-start-briefing
/* ============================================
   Student Quizzes Module
   SPA fragment: student/page/quizzes.html
============================================ */

(function () {
  'use strict';

  const WARNING_THRESHOLD_SECONDS = 5 * 60;

  const S = {
    quizzes: [],
    filtered: [],
    status: 'all',
    subjectId: '',
    search: '',
    selectedQuiz: null,
    attemptsByQuiz: new Map(),
    attemptMetaByQuiz: new Map(),
    take: null,
    timerId: null,
    isSubmitting: false,
  };

  let E = {};

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toast(message, type) {
    if (typeof showToast === 'function') {
      showToast(message, type || 'info');
      return;
    }
    console.log((type || 'info').toUpperCase() + ': ' + message);
  }

  function showPopup(message, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const title = String(opts.title || 'Confirm');
    const confirmLabel = String(opts.confirmText || 'OK');
    const cancelLabel = String(opts.cancelText || 'Cancel');
    const showCancel = opts.showCancel !== false;

    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'sq-popup-overlay';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');

      overlay.innerHTML = [
        '<div class="sq-popup" role="document">',
        '<h4 class="sq-popup-title">' + esc(title) + '</h4>',
        '<p class="sq-popup-message">' + esc(String(message || '')) + '</p>',
        '<div class="sq-popup-actions">',
        showCancel
          ? '<button type="button" class="sq-btn" data-popup-action="cancel">' + esc(cancelLabel) + '</button>'
          : '',
        '<button type="button" class="sq-btn" style="background:#2563eb;border-color:#2563eb;color:#fff;" data-popup-action="confirm">' + esc(confirmLabel) + '</button>',
        '</div>',
        '</div>'
      ].join('');

      const style = document.createElement('style');
      style.textContent = [
        '.sq-popup-overlay{position:fixed;inset:0;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;z-index:12000;padding:16px;}',
        '.sq-popup{width:min(420px,100%);background:#fff;border-radius:12px;box-shadow:0 24px 60px rgba(15,23,42,.25);padding:18px;}',
        '.sq-popup-title{margin:0 0 8px;font-size:1.05rem;color:#0f172a;}',
        '.sq-popup-message{margin:0 0 14px;color:#334155;line-height:1.45;}',
        '.sq-popup-actions{display:flex;gap:10px;justify-content:flex-end;}'
      ].join('');

      const cleanup = (result) => {
        document.removeEventListener('keydown', onKeyDown);
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        if (style.parentNode) style.parentNode.removeChild(style);
        resolve(result);
      };

      const onKeyDown = (event) => {
        if (event.key === 'Escape') {
          cleanup(false);
        }
      };

      overlay.addEventListener('click', (event) => {
        if (event.target === overlay) {
          cleanup(false);
          return;
        }

        const btn = event.target.closest('button[data-popup-action]');
        if (!btn) return;

        const action = String(btn.dataset.popupAction || 'cancel');
        cleanup(action === 'confirm');
      });

      document.addEventListener('keydown', onKeyDown);
      document.head.appendChild(style);
      document.body.appendChild(overlay);
    });
  }

  function getUser() {
    return typeof Auth !== 'undefined' && typeof Auth.getUser === 'function' ? Auth.getUser() : null;
  }

  function getStudentUuid() {
    const user = getUser();
    return String(user?.student_uuid || user?.uuid || '').trim();
  }

  function toArrayPayload(payload) {
    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload?.data)) return payload.data;
    if (Array.isArray(payload?.data?.data)) return payload.data.data;
    return [];
  }

  function toNumber(v, fallback) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function formatDateTime(v) {
    if (!v) return '-';
    const dt = new Date(v);
    if (Number.isNaN(dt.getTime())) return '-';
    return dt.toLocaleString();
  }

  function formatTimer(totalSeconds) {
    const safe = Math.max(0, Math.floor(totalSeconds));
    const mins = Math.floor(safe / 60);
    const secs = safe % 60;
    return String(mins).padStart(2, '0') + ':' + String(secs).padStart(2, '0');
  }

  function getApiBaseUrl() {
    return String(typeof API_BASE_URL !== 'undefined' ? API_BASE_URL : '').replace(/\/$/, '');
  }

  function toAccessibleImageUrl(rawPath) {
    return typeof resolveQuestionImageUrl === 'function'
      ? resolveQuestionImageUrl(rawPath)
      : String(rawPath || '').trim();
  }

  function toAbsoluteUrl(path) {
    const value = String(path || '').trim();
    if (!value) return '';
    if (/^https?:\/\//i.test(value)) return value;

    const base = getApiBaseUrl();
    if (!base) return value;

    if (value.startsWith('/api/') && /\/api$/i.test(base)) {
      return base + value.slice(4);
    }

    if (value.startsWith('/')) {
      return base + value;
    }

    return base + '/' + value.replace(/^\/+/, '');
  }

  function quizIdOf(quiz) {
    return toNumber(quiz?.quiz_id || quiz?.id, 0);
  }

  function draftKey(quizId) {
    return 'student_quiz_draft_' + String(quizId);
  }

  function isQuizActivated(quiz) {
    return Number(quiz?.is_activated || 0) === 1 || String(quiz?.status || '').toLowerCase() === 'active';
  }

  function isDateBeforeNow(v) {
    if (!v) return false;
    const dt = new Date(v);
    if (Number.isNaN(dt.getTime())) return false;
    return dt.getTime() < Date.now();
  }

  function isDateAfterNow(v) {
    if (!v) return false;
    const dt = new Date(v);
    if (Number.isNaN(dt.getTime())) return false;
    return dt.getTime() > Date.now();
  }

  function quizWindowBound(v) {
    if (!v) return null;
    const dt = new Date(v);
    return Number.isNaN(dt.getTime()) ? 'invalid' : dt.getTime();
  }

  // Mirrors QuizRepository::isQuizAvailableNow: empty bounds are unlimited.
  function isQuizWindowOpen(quiz) {
    const now = Date.now();
    const start = quizWindowBound(quiz?.start_date);
    const end = quizWindowBound(quiz?.end_date);
    if (start === 'invalid' || end === 'invalid') return false;
    if (start !== null && now < start) return false;
    if (end !== null && now > end) return false;
    return true;
  }

  function quizWindowReason(quiz) {
    const now = Date.now();
    const start = quizWindowBound(quiz?.start_date);
    const end = quizWindowBound(quiz?.end_date);
    if (start === 'invalid' || end === 'invalid') return 'Closed';
    if (start !== null && now < start) return 'Not Yet Available';
    if (end !== null && now > end) return 'Closed';
    return '';
  }

  function getQuizMeta(quiz) {
    const id = quizIdOf(quiz);
    return S.attemptMetaByQuiz.get(id) || {
      count: 0,
      submittedCount: 0,
      inProgressCount: 0,
      inProgressSubmissionId: 0,
      maxAttempts: toNumber(quiz?.max_attempts, 1),
      attemptsLeft: toNumber(quiz?.max_attempts, 1),
      bestPercent: null,
      avgPercent: null,
    };
  }

  function getQuizState(quiz) {
    const status = String(quiz?.status || '').toLowerCase();
    const meta = getQuizMeta(quiz);

    if (status !== 'active') {
      return 'hidden';
    }

    if (Number(quiz?.is_activated || 0) !== 1) {
      return 'locked';
    }

    if (meta.submittedCount > 0) {
      return 'completed';
    }

    // An attempt already in progress may always be continued.
    if (toNumber(meta.inProgressCount, 0) > 0) {
      return 'available';
    }

    if (!isQuizWindowOpen(quiz)) {
      return 'locked';
    }

    return 'available';
  }

  function statusLabel(status, quiz) {
    if (status === 'available') return 'Available';
    if (status === 'locked') {
      const reason = quiz ? quizWindowReason(quiz) : '';
      return reason || 'Locked';
    }
    if (status === 'completed') return 'Completed';
    return 'Hidden';
  }

  function cacheElements() {
    E = {
      root: document.getElementById('sqRoot'),
      list: document.getElementById('sqQuizList'),
      searchInput: document.getElementById('sqSearchInput'),
      subjectFilter: document.getElementById('sqSubjectFilter'),
      statusFilter: document.getElementById('sqStatusFilter'),
      refreshBtn: document.getElementById('sqRefreshBtn'),
      tabs: document.getElementById('sqStatusTabs'),
      statAvailable: document.getElementById('sqStatAvailable'),
      statCompleted: document.getElementById('sqStatCompleted'),
      statAverage: document.getElementById('sqStatAverage'),
      statBest: document.getElementById('sqStatBest'),

      detailModal: document.getElementById('sqDetailModal'),
      detailTitle: document.getElementById('sqDetailTitle'),
      detailHint: document.getElementById('sqDetailBriefHint'),
      detailDescription: document.getElementById('sqDetailDescription'),
      detailInfo: document.getElementById('sqDetailInfo'),
      detailSummary: document.getElementById('sqDetailSummary'),
      attemptHistory: document.getElementById('sqAttemptHistory'),
      detailCloseBtn: document.getElementById('sqDetailCloseBtn'),
      startQuizBtn: document.getElementById('sqStartQuizBtn'),

      takeModal: document.getElementById('sqTakeModal'),
      takeTitle: document.getElementById('sqTakeTitle'),
      timer: document.getElementById('sqTimer'),
      questionNav: document.getElementById('sqQuestionNav'),
      questionPage: document.getElementById('sqQuestionPage'),
      prevBtn: document.getElementById('sqPrevQuestionBtn'),
      nextBtn: document.getElementById('sqNextQuestionBtn'),
      saveDraftBtn: document.getElementById('sqSaveDraftBtn'),
      submitQuizBtn: document.getElementById('sqSubmitQuizBtn'),

      resultModal: document.getElementById('sqResultModal'),
      resultTitle: document.getElementById('sqResultTitle'),
      resultGrid: document.getElementById('sqResultGrid'),
      reviewBody: document.getElementById('sqReviewBody'),
      resultCloseBtn: document.getElementById('sqResultCloseBtn'),
    };
  }

  function openModal(modal) {
    if (!modal) return;
    modal.classList.add('show');
    modal.setAttribute('aria-hidden', 'false');
  }

  function closeModal(modal) {
    if (!modal) return;
    modal.classList.remove('show');
    modal.setAttribute('aria-hidden', 'true');
  }

  // fixerMarker: 2026-12-14 quiz-fullscreen
  function enterQuizFullscreen() {
    if (E.takeModal) E.takeModal.classList.add('sq-maximized');
    if (document.fullscreenElement) return;

    // Fullscreen the whole page so the page itself fills the screen. The
    // maximized modal class is the fallback when the browser denies it.
    const target = document.documentElement;
    const request = target.requestFullscreen || target.webkitRequestFullscreen || target.msRequestFullscreen;
    if (typeof request !== 'function') return;
    try {
      const result = request.call(target);
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch (_) {
      // Keep the maximized modal fallback.
    }
  }

  function exitQuizFullscreen() {
    if (E.takeModal) E.takeModal.classList.remove('sq-maximized');
    const exit = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
    if (typeof exit !== 'function') return;
    if (!document.fullscreenElement && !document.webkitFullscreenElement) return;
    try {
      const result = exit.call(document);
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch (_) {
      // Nothing else to do if the browser refuses to exit.
    }
  }

  function guardBeforeUnload(event) {
    if (!S.take || S.take.allowPause) return undefined;
    event.preventDefault();
    event.returnValue = '';
    return '';
  }

  function setLoading(message) {
    if (!E.list) return;
    E.list.innerHTML = '<div class="sq-loading"><i class="fas fa-circle-notch fa-spin"></i> ' + esc(message || 'Loading quizzes...') + '</div>';
  }

  function setEmpty(message) {
    if (!E.list) return;
    E.list.innerHTML = '<div class="sq-empty"><i class="fas fa-inbox"></i> ' + esc(message || 'No quizzes found.') + '</div>';
  }

  function setError(message) {
    if (!E.list) return;
    E.list.innerHTML = '<div class="sq-error"><i class="fas fa-triangle-exclamation"></i> ' + esc(message || 'Unable to load quizzes.') + '</div>';
  }

  function populateSubjectFilter() {
    if (!E.subjectFilter) return;

    const map = new Map();
    S.quizzes.forEach((q) => {
      const id = String(q.subject_id || q.course_id || '').trim();
      const label = String(q.subject_name || q.subject_code || q.class_name || '').trim();
      if (!id || !label) return;
      if (!map.has(id)) map.set(id, label);
    });

    const prev = E.subjectFilter.value;
    const options = ['<option value="">All subjects</option>'];

    Array.from(map.entries())
      .sort((a, b) => a[1].localeCompare(b[1]))
      .forEach(([id, label]) => {
        options.push('<option value="' + esc(id) + '">' + esc(label) + '</option>');
      });

    E.subjectFilter.innerHTML = options.join('');
    const hasPrev = Array.from(E.subjectFilter.options).some((opt) => opt.value === prev);
    if (hasPrev) E.subjectFilter.value = prev;
  }

  function updateStats() {
    const available = S.quizzes.filter((q) => getQuizState(q) === 'available').length;
    const completed = S.quizzes.filter((q) => getQuizMeta(q).submittedCount > 0).length;

    const allPercents = [];
    S.quizzes.forEach((q) => {
      const attempts = S.attemptsByQuiz.get(quizIdOf(q)) || [];
      attempts.forEach((a) => {
        const score = toNumber(a.score, NaN);
        const maxScore = toNumber(a.max_score, NaN);
        if (Number.isFinite(score) && Number.isFinite(maxScore) && maxScore > 0) {
          allPercents.push((score / maxScore) * 100);
        }
      });
    });

    const avg = allPercents.length
      ? (allPercents.reduce((sum, v) => sum + v, 0) / allPercents.length)
      : 0;
    const best = allPercents.length ? Math.max.apply(null, allPercents) : 0;

    if (E.statAvailable) E.statAvailable.textContent = String(available);
    if (E.statCompleted) E.statCompleted.textContent = String(completed);
    if (E.statAverage) E.statAverage.textContent = avg.toFixed(1) + '%';
    if (E.statBest) E.statBest.textContent = best.toFixed(1) + '%';
  }

  function applyFilters() {
    let rows = S.quizzes.slice();

    const activeStatus = S.status === 'all' ? String(E.statusFilter?.value || 'all') : S.status;

    if (activeStatus !== 'all') {
      rows = rows.filter((q) => getQuizState(q) === activeStatus);
    }

    const subjectId = String(E.subjectFilter?.value || S.subjectId || '').trim();
    if (subjectId) {
      rows = rows.filter((q) => String(q.subject_id || q.course_id || '') === subjectId);
    }

    const q = String(E.searchInput?.value || S.search || '').trim().toLowerCase();
    if (q) {
      rows = rows.filter((quiz) => {
        const descriptionText = window.LMSSanitize
          ? window.LMSSanitize.text(quiz.description || '')
          : String(quiz.description || '');
        const hay = [quiz.title, descriptionText, quiz.subject_name, quiz.subject_code, quiz.class_name]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      });
    }

    S.filtered = rows;
    renderList();
    updateStats();
  }

  function renderList() {
    if (!E.list) return;

    if (!S.filtered.length) {
      setEmpty('No quizzes match your filters.');
      return;
    }

    E.list.innerHTML = S.filtered.map((quiz) => {
      const id = quizIdOf(quiz);
      const state = getQuizState(quiz);
      const meta = getQuizMeta(quiz);
      const points = toNumber(quiz.total_points, 0);
      const questions = toNumber(quiz.question_count, 0);
      const duration = toNumber(quiz.duration_minutes, 0);
      const hasInProgress = toNumber(meta.inProgressCount, 0) > 0;
      const windowReason = quizWindowReason(quiz);
      const canStart = state !== 'locked' && (meta.attemptsLeft > 0 || hasInProgress);
      const startDisabledTitle = state === 'locked'
        ? (windowReason || 'Quiz is active but not activated yet')
        : 'You have reached the maximum number of attempts for this quiz';
      const startLabel = hasInProgress ? 'Continue' : 'Start';
      const startIcon = hasInProgress ? 'fa-rotate-right' : 'fa-play';
      const best = meta.bestPercent == null ? '-' : meta.bestPercent.toFixed(1) + '%';

      return [
        '<article class="sq-card">',
        '<div class="sq-head">',
        '<div>',
        '<h4>' + esc(quiz.title || ('Quiz #' + id)) + '</h4>',
        '<p>' + esc(quiz.subject_name || quiz.class_name || 'Subject not set') + '</p>',
        '</div>',
        '<span class="sq-badge ' + state + '">' + esc(statusLabel(state, quiz)) + '</span>',
        '</div>',
        '<div class="sq-meta">',
        '<div class="sq-row"><span>Questions</span><strong>' + questions + '</strong></div>',
        '<div class="sq-row"><span>Total Points</span><strong>' + points + '</strong></div>',
        '<div class="sq-row"><span>Duration</span><strong>' + (duration > 0 ? duration + ' min' : '-') + '</strong></div>',
        '<div class="sq-row"><span>Attempts</span><strong>' + meta.count + '/' + meta.maxAttempts + '</strong></div>',
        '<div class="sq-row"><span>Best Score</span><strong>' + esc(best) + '</strong></div>',
        '<div class="sq-row"><span>Available From</span><strong>' + esc(formatDateTime(quiz.start_date)) + '</strong></div>',
        '<div class="sq-row"><span>Available To</span><strong>' + esc(formatDateTime(quiz.end_date)) + '</strong></div>',
        '</div>',
        '<div class="sq-actions">',
        '<button class="sq-btn" data-action="details" data-id="' + id + '"><i class="fas fa-eye"></i> Details</button>',
        canStart
          ? '<button class="sq-btn" style="background:#2563eb;border-color:#2563eb;color:#fff;" data-action="start" data-id="' + id + '"><i class="fas ' + startIcon + '"></i> ' + startLabel + '</button>'
          : '<button class="sq-btn" disabled title="' + esc(startDisabledTitle) + '"><i class="fas fa-lock"></i> ' + (state === 'locked' ? (windowReason || 'Locked') : 'Max Attempts Reached') + '</button>',
        '</div>',
        '</article>'
      ].join('');
    }).join('');
  }

  function renderDetail(quiz) {
    if (!quiz || !E.detailInfo || !E.detailSummary || !E.attemptHistory) return;

    const id = quizIdOf(quiz);
    const meta = getQuizMeta(quiz);
    const state = getQuizState(quiz);
    const hasInProgress = toNumber(meta.inProgressCount, 0) > 0;
    const canStart = state !== 'locked' && (meta.attemptsLeft > 0 || hasInProgress);
    const windowReason = quizWindowReason(quiz);

    if (E.detailTitle) {
      E.detailTitle.textContent = quiz.title || ('Quiz #' + id);
    }

    // fixerMarker: 2026-12-15 quiz-pre-start-briefing
    // The briefing surfaces the teacher's rich description before an attempt
    // starts. Rendering goes through the shared sanitizer; when it is missing
    // we fall back to escaped plain text rather than injecting raw HTML.
    if (E.detailDescription) {
      const raw = quiz.description == null ? '' : String(quiz.description).trim();
      const html = raw
        ? (window.LMSSanitize ? window.LMSSanitize.html(raw) : esc(raw))
        : '';
      if (html && html.trim()) {
        E.detailDescription.innerHTML = html;
        E.detailDescription.classList.remove('is-empty');
      } else {
        E.detailDescription.textContent = 'No description provided.';
        E.detailDescription.classList.add('is-empty');
      }
    }

    if (E.detailHint) {
      let hint = 'Review the quiz details below, then start when you are ready.';
      if (hasInProgress) {
        hint = 'You have an attempt in progress. Continue where you left off.';
      } else if (state === 'locked') {
        if (windowReason === 'Not Yet Available') {
          hint = 'This quiz is not available yet. Start: '
            + formatDateTime(quiz.start_date) + '. Time Due: ' + formatDateTime(quiz.end_date) + '.';
        } else if (windowReason === 'Closed') {
          hint = 'This quiz is closed. Start: '
            + formatDateTime(quiz.start_date) + '. Time Due: ' + formatDateTime(quiz.end_date) + '.';
        } else {
          hint = 'This quiz has not been activated by your teacher yet.';
        }
      } else if (meta.attemptsLeft <= 0) {
        hint = 'You have used all allowed attempts for this quiz.';
      }
      E.detailHint.textContent = hint;
    }

    E.detailInfo.innerHTML = [
      '<div class="sq-row"><span>Subject</span><strong>' + esc(quiz.subject_name || '-') + '</strong></div>',
      '<div class="sq-row"><span>Class</span><strong>' + esc(quiz.class_name || '-') + '</strong></div>',
      '<div class="sq-row"><span>Status</span><strong>' + esc(statusLabel(state, quiz)) + '</strong></div>',
      '<div class="sq-row"><span>Duration</span><strong>' + esc(String(toNumber(quiz.duration_minutes, 0))) + ' min</strong></div>',
      '<div class="sq-row"><span>Total Points</span><strong>' + esc(String(toNumber(quiz.total_points, 0))) + '</strong></div>',
      '<div class="sq-row"><span>Questions</span><strong>' + esc(String(toNumber(quiz.question_count, 0))) + '</strong></div>',
      '<div class="sq-row"><span>Attempts Allowed</span><strong>' + esc(String(meta.maxAttempts)) + '</strong></div>',
      '<div class="sq-row"><span>Attempts Used</span><strong>' + esc(String(meta.count)) + '</strong></div>',
      '<div class="sq-row"><span>Attempts Left</span><strong>' + esc(String(meta.attemptsLeft)) + '</strong></div>',
      '<div class="sq-row"><span>Start</span><strong>' + esc(formatDateTime(quiz.start_date)) + '</strong></div>',
      '<div class="sq-row"><span>Time Due</span><strong>' + esc(formatDateTime(quiz.end_date)) + '</strong></div>'
    ].join('');

    E.detailSummary.innerHTML = [
      '<div class="sq-row"><span>Total Attempts</span><strong>' + esc(String(meta.count)) + '</strong></div>',
      '<div class="sq-row"><span>Submitted Attempts</span><strong>' + esc(String(meta.submittedCount)) + '</strong></div>',
      '<div class="sq-row"><span>Attempts Left</span><strong>' + esc(String(meta.attemptsLeft)) + '</strong></div>',
      '<div class="sq-row"><span>Best Score</span><strong>' + esc(meta.bestPercent == null ? '-' : meta.bestPercent.toFixed(1) + '%') + '</strong></div>',
      '<div class="sq-row"><span>Average Score</span><strong>' + esc(meta.avgPercent == null ? '-' : meta.avgPercent.toFixed(1) + '%') + '</strong></div>'
    ].join('');

    const attempts = S.attemptsByQuiz.get(id) || [];
    if (!attempts.length) {
      E.attemptHistory.innerHTML = 'No attempts yet.';
    } else {
      E.attemptHistory.innerHTML = [
        '<table class="sq-attempt-table">',
        '<thead><tr><th>Attempt</th><th>Status</th><th>Score</th><th>Percent</th><th>Submitted</th><th>Action</th></tr></thead>',
        '<tbody>',
        attempts.map((a) => {
          const score = toNumber(a.score, 0);
          const maxScore = toNumber(a.max_score, 0);
          const percent = maxScore > 0 ? ((score / maxScore) * 100).toFixed(1) + '%' : '-';
          const isSubmitted = String(a.status || '').toLowerCase() === 'submitted';
          return [
            '<tr>',
            '<td>' + esc(String(a.attempt || '-')) + '</td>',
            '<td>' + esc(String(a.status || '-')) + '</td>',
            '<td>' + esc(String(score)) + '/' + esc(String(maxScore)) + '</td>',
            '<td>' + esc(percent) + '</td>',
            '<td>' + esc(formatDateTime(a.submitted_at || a.created_at)) + '</td>',
            '<td>' + (isSubmitted
              ? '<button class="sq-btn" data-action="view-result" data-submission-id="' + esc(String(a.submission_id)) + '">View Result</button>'
              : (String(a.status || '').toLowerCase() === 'in_progress'
                ? '<button class="sq-btn" data-action="continue-attempt" data-submission-id="' + esc(String(a.submission_id)) + '">Continue</button>'
                : '-')) + '</td>',
            '</tr>'
          ].join('');
        }).join(''),
        '</tbody></table>'
      ].join('');
    }

    if (E.startQuizBtn) {
      E.startQuizBtn.disabled = !canStart;
      E.startQuizBtn.textContent = canStart
        ? (hasInProgress ? 'Continue Quiz' : 'Start Quiz')
        : (state === 'locked' ? 'Quiz Locked' : 'Max Attempts Reached');
    }
  }

  async function loadQuizAttempts(quiz) {
    const id = quizIdOf(quiz);
    if (!id) return;

    try {
      const res = await QuizAPI.getMyAttempts(id);
      const payload = res?.data || res || {};
      const attempts = Array.isArray(payload.attempts) ? payload.attempts : [];
      const maxAttempts = toNumber(payload.max_attempts, toNumber(quiz.max_attempts, 1));
      const submitted = attempts.filter((a) => String(a.status || '').toLowerCase() === 'submitted');
      const inProgress = attempts.filter((a) => String(a.status || '').toLowerCase() === 'in_progress');
      const inProgressSorted = inProgress
        .slice()
        .sort((a, b) => toNumber(b.attempt, 0) - toNumber(a.attempt, 0));
      const latestInProgress = inProgressSorted.length ? inProgressSorted[0] : null;
      const percents = submitted
        .map((a) => {
          const score = toNumber(a.score, NaN);
          const maxScore = toNumber(a.max_score, NaN);
          return Number.isFinite(score) && Number.isFinite(maxScore) && maxScore > 0
            ? (score / maxScore) * 100
            : null;
        })
        .filter((v) => v != null);

      S.attemptsByQuiz.set(id, attempts);
      S.attemptMetaByQuiz.set(id, {
        count: attempts.length,
        submittedCount: submitted.length,
        inProgressCount: inProgress.length,
        inProgressSubmissionId: toNumber(latestInProgress?.submission_id, 0),
        maxAttempts: maxAttempts,
        attemptsLeft: Math.max(0, maxAttempts - attempts.length),
        bestPercent: percents.length ? Math.max.apply(null, percents) : null,
        avgPercent: percents.length ? (percents.reduce((sum, v) => sum + v, 0) / percents.length) : null,
      });
    } catch (_) {
      S.attemptsByQuiz.set(id, []);
      S.attemptMetaByQuiz.set(id, {
        count: 0,
        submittedCount: 0,
        inProgressCount: 0,
        inProgressSubmissionId: 0,
        maxAttempts: toNumber(quiz.max_attempts, 1),
        attemptsLeft: toNumber(quiz.max_attempts, 1),
        bestPercent: null,
        avgPercent: null,
      });
    }
  }

  async function loadQuizzes() {
    setLoading('Loading quizzes...');

    try {
      const studentUuid = getStudentUuid();
      if (!studentUuid) {
        throw new Error('Student session is missing required identifiers.');
      }

      const coursesResponse = await API.get(API_ENDPOINTS.STUDENT_COURSES(studentUuid));
      const courses = toArrayPayload(coursesResponse);

      if (!courses.length) {
        S.quizzes = [];
        S.filtered = [];
        populateSubjectFilter();
        applyFilters();
        return;
      }

      const quizResponses = await Promise.allSettled(
        courses.map((course) => {
          const id = toNumber(course.course_id, 0);
          if (!id) {
            return Promise.resolve({ data: { quizzes: [] } });
          }
          return QuizAPI.getByCourse(id);
        })
      );

      const rows = [];
      quizResponses.forEach((result, idx) => {
        if (result.status !== 'fulfilled') {
          return;
        }

        const payload = result.value?.data || result.value || {};
        const quizzes = Array.isArray(payload.quizzes) ? payload.quizzes : [];
        const course = courses[idx] || {};

        quizzes.forEach((q) => {
          rows.push(Object.assign({}, q, {
            course_id: toNumber(q.course_id, toNumber(course.course_id, 0)),
            subject_id: q.subject_id || course.subject_id || null,
            subject_name: q.subject_name || course.subject_name || '-',
            subject_code: q.subject_code || course.subject_code || '-',
            class_name: q.class_name || course.class_name || '-',
          }));
        });
      });

      const uniqueByQuizId = new Map();
      rows.forEach((r) => {
        const id = quizIdOf(r);
        if (!id) return;
        uniqueByQuizId.set(id, r);
      });

      S.quizzes = Array.from(uniqueByQuizId.values())
        .filter((quiz) => String(quiz?.status || '').toLowerCase() === 'active')
        .sort((a, b) => {
        const aDate = new Date(a.start_date || a.created_at || 0).getTime();
        const bDate = new Date(b.start_date || b.created_at || 0).getTime();
        return bDate - aDate;
      });

      await Promise.all(S.quizzes.map((quiz) => loadQuizAttempts(quiz)));

      populateSubjectFilter();
      applyFilters();
    } catch (error) {
      console.error('Failed to load student quizzes', error);
      setError(error?.message || 'Failed to load quizzes.');
      toast('Failed to load quizzes.', 'error');
    }
  }

  function getQuestionType(question) {
    return String(question?.question_type || 'multiple_choice').toLowerCase();
  }

  function normalizeQuestionOptions(question) {
    if (!Array.isArray(question?.options)) {
      return [];
    }
    return question.options
      .map((opt) => ({
        label: String(opt?.option_label || opt?.label || '').trim().toUpperCase(),
        text: String(opt?.option_text || opt?.text || '').trim(),
      }))
      .filter((opt) => opt.label || opt.text)
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  // Show review answers as "A. Dog" when the attempt snapshot has option text.
  // True/false questions have no stored options: the student submits A/B, so
  // display the normalized true/false value instead of the raw option label.
  // Falls back to the raw value for essays and older attempts without options.
  function formatReviewAnswer(answer, options, questionType) {
    const raw = String(answer == null ? '' : answer);
    if (raw === '' || raw === '-') {
      return raw || '-';
    }

    if (String(questionType || '').trim().toLowerCase() === 'true_false') {
      return normalizeReviewAnswer(raw, questionType);
    }

    const label = raw.trim().toUpperCase();
    const match = normalizeQuestionOptions({ options: options })
      .find((opt) => opt.label === label && opt.text);
    return match ? label + '. ' + match.text : raw;
  }

  function setAnswer(questionId, answerValue) {
    if (!S.take) return;
    S.take.answers[String(questionId)] = String(answerValue || '');
    renderQuestionNav();
    updatePageButtons();
  }

  function getPerPage() {
    if (!S.take) return 1;
    return Math.max(1, Math.min(100, Math.floor(toNumber(S.take.perPage, 1)) || 1));
  }

  function getPageStart(index) {
    const perPage = getPerPage();
    const safe = Math.max(0, Math.floor(toNumber(index, 0)));
    return Math.floor(safe / perPage) * perPage;
  }

  function getPageEnd(pageStart) {
    if (!S.take) return pageStart;
    return Math.min(pageStart + getPerPage(), S.take.questions.length) - 1;
  }

  function countUnansweredOnPage(pageStart) {
    if (!S.take) return 0;
    const end = getPageEnd(pageStart);
    let unanswered = 0;
    for (let i = pageStart; i <= end; i++) {
      const q = S.take.questions[i];
      const qid = String(q?.question_id || i);
      if (String(S.take.answers[qid] ?? '').trim() === '') unanswered += 1;
    }
    return unanswered;
  }

  function renderQuestionNav() {
    if (!S.take || !E.questionNav) return;

    const locked = Boolean(S.take.preventBacktracking);
    const pageStart = getPageStart(S.take.currentIndex);
    const pageEnd = getPageEnd(pageStart);
    const total = S.take.questions.length;
    const cur = Math.max(0, Math.min(S.take.currentIndex || 0, total - 1));
    const windowSize = 2; // show current +/- 2
    const show = new Set([0, total - 1]);

    // Always show a small window around the current question/page.
    for (let i = cur - windowSize; i <= cur + windowSize; i++) {
      if (i >= 0 && i < total) show.add(i);
    }
    // Also show the current page range edges when questions_per_page > 1.
    if (pageStart >= 0 && pageStart < total) show.add(pageStart);
    if (pageEnd >= 0 && pageEnd < total) show.add(pageEnd);

    const indices = Array.from(show).sort((a, b) => a - b);
    let html = '';
    let prev = -1;

    for (const idx of indices) {
      if (prev !== -1 && idx - prev > 1) {
        html += '<span class="sq-qbtn sq-qellipsis" aria-hidden="true">…</span>';
      }
      prev = idx;

      const q = S.take.questions[idx];
      const qid = String(q?.question_id || idx);
      const answered = String(S.take.answers[qid] || '').trim() !== '';
      const onCurrentPage = idx >= pageStart && idx <= pageEnd;
      const classes = [
        'sq-qbtn',
        onCurrentPage ? 'active' : '',
        answered ? 'answered' : '',
        locked ? 'locked' : ''
      ].filter(Boolean).join(' ');
      const disabled = locked ? ' disabled title="Question navigation is disabled for this quiz"' : '';
      html += '<button class="' + classes + '" data-q-index="' + idx + '"' + disabled + '>' + (idx + 1) + '</button>';
    }

    E.questionNav.innerHTML = html;
  }

  // Re-read the policy before every move: a quiz switched to "Prevent Going
  // Back" while a tab was open must lock that stale tab on its next click.
  async function refreshSubmissionPolicy() {
    if (!S.take || !S.take.submissionId) return;
    try {
      const res = await QuizAPI.getSubmissionPolicy(S.take.submissionId);
      const payload = res?.data || res || {};
      S.take.preventBacktracking = Number(payload.prevent_backtracking || 0) === 1;
      S.take.allowPause = Number(payload.allow_pause || 0) === 1;
      S.take.perPage = Math.max(1, Math.min(100, toNumber(payload.questions_per_page, S.take.perPage || 1)));
      S.take.furthestPosition = toNumber(payload.furthest_position, 0);
    } catch (error) {
      console.warn('Could not refresh quiz navigation policy', error);
    }
    renderQuestionNav();
    renderQuestionPage();
  }

  // Report the question being left and its answer. The server keeps the first
  // answer for a locked quiz, so going back in a stale tab cannot change it.
  async function recordNavigation(fromIndex, toIndex) {
    if (!S.take || !S.take.submissionId) return false;
    const question = S.take.questions[fromIndex];
    const qid = String(question?.question_id || fromIndex);
    const answer = String(S.take.answers[qid] ?? '').trim();

    try {
      const res = await QuizAPI.recordProgress(S.take.submissionId, {
        position: fromIndex,
        next_position: toIndex,
        answer: answer,
      });
      const payload = res?.data || res || {};
      S.take.preventBacktracking = Number(payload.prevent_backtracking || 0) === 1;
      S.take.allowPause = Number(payload.allow_pause || 0) === 1;
      S.take.perPage = Math.max(1, Math.min(100, toNumber(payload.questions_per_page, S.take.perPage || 1)));
      S.take.furthestPosition = toNumber(payload.furthest_position, 0);
      return true;
    } catch (error) {
      toast(error?.message || 'Navigation is blocked for this quiz.', 'error');
      return false;
    }
  }

  // Capture every question on the page being left. Locked quizzes require all
  // answers first (checked by the caller); the server advances one position at
  // a time, so pagination walks the page question by question.
  async function recordPageProgress(pageStart) {
    if (!S.take || !S.take.submissionId) return false;
    const end = getPageEnd(pageStart);

    // Free-navigation quizzes submit every answer at the end, so a page turn
    // only needs a single marker. Sending one request per question would mean
    // up to 100 calls per page for a large page size.
    if (!S.take.preventBacktracking) {
      return recordNavigation(end, Math.min(end + 1, S.take.questions.length - 1));
    }

    // Locked quizzes must capture and lock every answer on the page before it
    // can be left. The server advances one position at a time.
    for (let i = pageStart; i <= end; i++) {
      const next = Math.min(i + 1, S.take.questions.length - 1);
      const recorded = await recordNavigation(i, next);
      if (!recorded) return false;
    }
    return true;
  }

  // Mark the opened page as reached without locking answers. Required for
  // multi-question pages when Prevent Going Back rejects later positions.
  async function advanceToPage(pageStart) {
    if (!S.take || !S.take.submissionId) return false;
    const pageEnd = getPageEnd(pageStart);
    try {
      const res = await QuizAPI.advancePage(S.take.submissionId, pageEnd);
      const payload = res?.data || res || {};
      S.take.furthestPosition = Math.max(
        toNumber(S.take.furthestPosition, 0),
        toNumber(payload.furthest_position, pageEnd)
      );
      return true;
    } catch (error) {
      toast(error?.message || 'Unable to open the next page of this quiz.', 'error');
      return false;
    }
  }

  async function goToQuestion(idx) {
    if (!S.take || idx < 0 || idx >= S.take.questions.length) return;
    const fromPageStart = getPageStart(S.take.currentIndex);
    const targetPageStart = getPageStart(idx);

    // Selecting another question on the same page never needs a server move.
    if (targetPageStart === fromPageStart) {
      S.take.currentIndex = idx;
      saveDraft(false);
      renderQuestionNav();
      renderQuestionPage();
      return;
    }

    // Prevent Going Back only allows forward movement, one page at a time.
    if (S.take.preventBacktracking) {
      toast('Page navigation is disabled for this quiz.', 'error');
      return;
    }

    const recorded = await recordPageProgress(fromPageStart);
    if (!recorded) return;

    S.take.currentIndex = idx;
    saveDraft(false);
    renderQuestionNav();
    renderQuestionPage();
  }

  async function goToNextPage() {
    if (!S.take) return;
    const pageStart = getPageStart(S.take.currentIndex);
    const nextStart = pageStart + getPerPage();
    if (nextStart >= S.take.questions.length) return;

    const unanswered = countUnansweredOnPage(pageStart);
    if (S.take.preventBacktracking && unanswered > 0) {
      toast(
        getPerPage() === 1
          ? 'Please answer this question before continuing.'
          : 'Answer all questions on this page before continuing.',
        'error'
      );
      renderQuestionNav();
      renderQuestionPage();
      return;
    }

    const recorded = await recordPageProgress(pageStart);
    if (!recorded) return;

    // A paginated locked quiz must mark the whole next page as reached before
    // its answers are accepted at submit time.
    if (S.take.preventBacktracking) {
      const advanced = await advanceToPage(nextStart);
      if (!advanced) return;
    }

    S.take.currentIndex = nextStart;
    saveDraft(false);
    renderQuestionNav();
    renderQuestionPage();
  }

  async function goToPrevPage() {
    if (!S.take || S.take.preventBacktracking) return;
    const pageStart = getPageStart(S.take.currentIndex);
    const prevStart = Math.max(0, pageStart - getPerPage());
    if (prevStart === pageStart) return;

    const recorded = await recordPageProgress(pageStart);
    if (!recorded) return;

    S.take.currentIndex = prevStart;
    saveDraft(false);
    renderQuestionNav();
    renderQuestionPage();
  }

  // Keep Previous/Next in sync with the current page and the Prevent Going
  // Back rule: a locked quiz cannot page back and cannot leave a page until
  // every question on it is answered. Called on answer changes so the state
  // updates without re-rendering the page (which would drop textarea focus).
  function updatePageButtons() {
    if (!S.take) return;
    const total = S.take.questions.length;
    const pageStart = getPageStart(S.take.currentIndex);
    if (E.prevBtn) {
      E.prevBtn.disabled = Boolean(S.take.preventBacktracking) || pageStart <= 0;
    }
    if (E.nextBtn) {
      const atLastPage = pageStart + getPerPage() >= total;
      const pageIncomplete = Boolean(S.take.preventBacktracking) && countUnansweredOnPage(pageStart) > 0;
      E.nextBtn.disabled = atLastPage || pageIncomplete;
    }
  }

  // fixerMarker: 2026-12-14 quiz-questions-per-page
  function renderQuestionPage() {
    if (!S.take || !E.questionPage) return;

    const total = S.take.questions.length;
    const pageStart = getPageStart(S.take.currentIndex);
    const pageEnd = getPageEnd(pageStart);
    const questions = S.take.questions.slice(pageStart, pageEnd + 1);

    E.questionPage.innerHTML = questions.map((question, offset) => {
      return renderQuestionBlock(question, pageStart + offset, total);
    }).join('');

    E.questionPage.querySelectorAll('input[type="radio"][data-qid]').forEach((input) => {
      input.addEventListener('change', (event) => {
        setAnswer(String(event.target.dataset.qid || ''), event.target.value);
        const block = event.target.closest('.sq-question');
        if (block) {
          block.querySelectorAll('.sq-option').forEach((label) => {
            label.classList.toggle('selected', Boolean(label.querySelector('input')?.checked));
          });
        }
      });
    });

    E.questionPage.querySelectorAll('textarea[data-qid]').forEach((textarea) => {
      textarea.addEventListener('input', (event) => {
        setAnswer(String(event.target.dataset.qid || ''), event.target.value || '');
      });
    });

    updatePageButtons();
  }

  function renderQuestionBlock(question, idx, total) {
    const type = getQuestionType(question);
    const qid = String(question.question_id || idx);
    const currentAnswer = String(S.take.answers[qid] || '');
    const imagePath = toAccessibleImageUrl(question.image_question || question.image_name || '');
    const imageUrl = toAbsoluteUrl(imagePath);
    const points = toNumber(question.points, 0);

    let optionsHtml = '';
    if (type === 'multiple_choice' || type === 'true_false') {
      let options = normalizeQuestionOptions(question);
      if (!options.length && type === 'true_false') {
        options = [
          { label: 'A', text: 'True' },
          { label: 'B', text: 'False' }
        ];
      }

      optionsHtml = '<div class="sq-options">' + options.map((opt) => {
        const value = opt.label || opt.text;
        const selected = currentAnswer === value;
        return [
          '<label class="sq-option' + (selected ? ' selected' : '') + '">',
          '<input type="radio" name="sqOption_' + esc(qid) + '" value="' + esc(value) + '" ' + (selected ? 'checked' : '') + ' data-qid="' + esc(qid) + '">',
          '<span><strong>' + esc(opt.label) + '.</strong> ' + esc(opt.text) + '</span>',
          '</label>'
        ].join('');
      }).join('') + '</div>';
    } else {
      optionsHtml = '<textarea class="sq-textarea" data-qid="' + esc(qid) + '" placeholder="Type your answer here...">' + esc(currentAnswer) + '</textarea>';
    }

    return [
      '<section class="sq-question" data-question-index="' + idx + '">',
      '<h4>Q' + (idx + 1) + ' of ' + total + ': ' + esc(String(question.question_text || '-')) + '</h4>',
      '<div style="font-size: 0.78rem; color: #64748b; margin-bottom: 0.5rem">Type: ' + esc(type.replace(/_/g, ' ')) + ' • Points: ' + esc(String(points)) + '</div>',
      imageUrl
        ? '<div style="margin-bottom: 0.6rem"><img src="' + esc(imageUrl) + '" alt="Question image" style="max-width: 100%; border-radius: 10px; border: 1px solid #e2e8f0" /></div>'
        : '',
      optionsHtml,
      '</section>'
    ].join('');
  }

  function updateTimerDisplay() {
    if (!E.timer || !S.take) return;
    E.timer.textContent = formatTimer(S.take.timeLeftSeconds);
  }

  function stopTimer() {
    if (S.timerId) {
      clearInterval(S.timerId);
      S.timerId = null;
    }
  }

  function startTimer() {
    stopTimer();
    if (!S.take) return;

    updateTimerDisplay();
    S.timerId = setInterval(async () => {
      if (!S.take) {
        stopTimer();
        return;
      }

      S.take.timeLeftSeconds -= 1;
      if (S.take.timeLeftSeconds <= 0) {
        S.take.timeLeftSeconds = 0;
        updateTimerDisplay();
        stopTimer();
        toast('Time is up. Submitting your quiz now.', 'warning');
        await submitCurrentQuiz(true);
        return;
      }

      if (!S.take.warned && S.take.timeLeftSeconds <= WARNING_THRESHOLD_SECONDS) {
        S.take.warned = true;
        toast('Warning: less than 5 minutes remaining.', 'warning');
      }

      updateTimerDisplay();
    }, 1000);
  }

  function saveDraft(notify = true) {
    if (!S.take || !S.take.quiz) return;

    const payload = {
      submissionId: S.take.submissionId,
      answers: S.take.answers,
      currentIndex: S.take.currentIndex,
      timeLeftSeconds: S.take.timeLeftSeconds,
      savedAt: new Date().toISOString(),
    };

    try {
      localStorage.setItem(draftKey(quizIdOf(S.take.quiz)), JSON.stringify(payload));
      // Navigation saves silently; only an explicit Save Draft confirms.
      if (notify) toast('Draft saved locally.', 'success');
    } catch (error) {
      toast('Unable to save draft on this browser.', 'error');
    }
  }

  function restoreDraft(quizId) {
    try {
      const raw = localStorage.getItem(draftKey(quizId));
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function clearDraft(quizId) {
    try {
      localStorage.removeItem(draftKey(quizId));
    } catch (_) {
      // Ignore storage cleanup errors.
    }
  }

  function canReviewAnswers(quiz) {
    const mode = String(quiz?.show_results || 'after_end').toLowerCase();
    if (mode === 'never') return false;
    if (mode === 'instant') return true;
    if (mode === 'after_end') {
      return isDateBeforeNow(quiz?.end_date);
    }
    return false;
  }

  function normalizeReviewAnswer(value, questionType) {
    const raw = String(value == null ? '' : value).trim().toLowerCase();
    const type = String(questionType || '').trim().toLowerCase();

    const booleanLikeValues = ['a', 'b', 'true', 'false', '1', '0', 't', 'f', 'yes', 'no'];
    const treatAsTrueFalse = type === 'true_false' || booleanLikeValues.includes(raw);

    if (!treatAsTrueFalse) {
      return raw;
    }

    if (['a', 'true', '1', 't', 'yes'].includes(raw)) return 'true';
    if (['b', 'false', '0', 'f', 'no'].includes(raw)) return 'false';
    return raw;
  }

  function renderResult(resultPayload) {
    if (!E.resultGrid || !E.reviewBody) return;

    const quiz = resultPayload.quiz || S.selectedQuiz;
    const submission = resultPayload.submission || {};
    const score = toNumber(submission.score, 0);
    const maxScore = toNumber(submission.max_score, 0);
    const percent = maxScore > 0 ? (score / maxScore) * 100 : 0;

    if (E.resultTitle) {
      E.resultTitle.textContent = 'Result: ' + String(quiz?.title || 'Quiz');
    }

    E.resultGrid.innerHTML = [
      '<div class="sq-result-card"><p>Score</p><h4>' + esc(String(score)) + ' / ' + esc(String(maxScore)) + '</h4></div>',
      '<div class="sq-result-card"><p>Percentage</p><h4>' + percent.toFixed(1) + '%</h4></div>',
      '<div class="sq-result-card"><p>Attempt</p><h4>' + esc(String(submission.attempt || '-')) + '</h4></div>'
    ].join('');

    const questions = Array.isArray(resultPayload.questions) ? resultPayload.questions : [];
    const answers = resultPayload.answers || {};

    if (!canReviewAnswers(quiz)) {
      E.reviewBody.innerHTML = 'Review answers is disabled for this quiz.';
    } else if (!questions.length) {
      E.reviewBody.innerHTML = 'Detailed answer review is not available for this attempt.';
    } else {
      E.reviewBody.innerHTML = questions.map((q, idx) => {
        const qid = String(q.question_id || idx);
        const yourAnswer = String(q.student_answer != null ? q.student_answer : (answers[qid] || '-'));
        const correctAnswer = String(q.correct_answer || '-');
        const reviewOptions = Array.isArray(q.options) ? q.options : [];
        const yourAnswerLabel = formatReviewAnswer(yourAnswer, reviewOptions, q.question_type);
        const correctAnswerLabel = formatReviewAnswer(correctAnswer, reviewOptions, q.question_type);
        const explanation = String(q.explanation || '-');
        const hasBackendCorrectness = q.is_correct !== undefined && q.is_correct !== null;
        const isCorrect = hasBackendCorrectness
          ? (q.is_correct === true || q.is_correct === 1 || q.is_correct === '1')
          : (yourAnswer !== '-' && normalizeReviewAnswer(yourAnswer, q.question_type) === normalizeReviewAnswer(correctAnswer, q.question_type));

        return [
          '<article class="sq-review-item">',
          '<h6>Q' + (idx + 1) + '. ' + esc(String(q.question_text || '-')) + '</h6>',
          '<p><strong>Your Answer:</strong> ' + esc(yourAnswerLabel) + '</p>',
          '<p><strong>Correct Answer:</strong> ' + esc(correctAnswerLabel) + '</p>',
          '<p><strong>Status:</strong> ' + (isCorrect ? '<span style="color:#166534;">Correct</span>' : '<span style="color:#991b1b;">Incorrect</span>') + '</p>',
          '<p><strong>Explanation:</strong> ' + esc(explanation) + '</p>',
          '</article>'
        ].join('');
      }).join('');
    }

    closeModal(E.takeModal);
    closeModal(E.detailModal);
    openModal(E.resultModal);
  }

  async function openSubmissionResult(submissionId) {
    try {
      const response = await QuizAPI.getSubmissionById(submissionId);
      const payload = response?.data || response || {};
      const questions = Array.isArray(payload.questions) ? payload.questions : [];
      const answers = payload.answers && typeof payload.answers === 'object' ? payload.answers : {};
      const submission = Object.assign({}, payload);
      delete submission.questions;
      delete submission.answers;
      renderResult({ quiz: S.selectedQuiz, submission: submission, questions: questions, answers: answers });
    } catch (error) {
      toast(error?.message || 'Unable to load attempt result.', 'error');
    }
  }

  async function refreshQuizAttempts(quiz) {
    await loadQuizAttempts(quiz);
    applyFilters();
    if (S.selectedQuiz && quizIdOf(S.selectedQuiz) === quizIdOf(quiz)) {
      renderDetail(quiz);
    }
  }

  // fixerMarker: 2026-12-15 quiz-pre-start-briefing
  // Opening a quiz now always shows the briefing first. Attempt data is
  // rendered immediately from the cached snapshot, then refreshed in the
  // background so the Start/Continue button reflects the latest attempt.
  function openBriefing(quiz) {
    if (!quiz) return;

    S.selectedQuiz = quiz;
    renderDetail(quiz);
    openModal(E.detailModal);

    loadQuizAttempts(quiz)
      .then(() => {
        if (S.selectedQuiz && quizIdOf(S.selectedQuiz) === quizIdOf(quiz)) {
          renderDetail(quiz);
        }
      })
      .catch(() => {});
  }

  async function submitCurrentQuiz(isAutoSubmit) {
    if (!S.take || S.isSubmitting) return;

    const quiz = S.take.quiz;
    const quizId = quizIdOf(quiz);
    // Count answered vs unanswered
    const totalQuestions = Array.isArray(S.take.questions) ? S.take.questions.length : 0;
    const answeredCount = Object.entries(S.take.answers || {}).filter(([, v]) => String(v || '').trim() !== '').length;
    const unansweredCount = Math.max(0, totalQuestions - answeredCount);

    if (unansweredCount > 0 && !isAutoSubmit) {
      await showPopup('You have ' + String(unansweredCount) + ' unanswered question' + (unansweredCount === 1 ? '' : 's') + '. Please answer all questions before submitting.', {
        title: 'Unanswered Questions',
        confirmText: 'OK',
        showCancel: false,
      });
      return;
    }

    // Build payload for submission. For each question include either the provided answer,
    // or if this is an auto-submit include a blank placeholder { answer: null }.
    // Correctness is never sent by the client; the server grades against the
    // immutable answer key each question was served with.
    const questionsPayload = (Array.isArray(S.take.questions) ? S.take.questions : []).map((q, idx) => {
      const qid = toNumber(q.question_id || q.id || (idx + 1), 0);
      const raw = (S.take.answers && (S.take.answers[String(qid)] !== undefined)) ? S.take.answers[String(qid)] : '';
      const trimmed = String(raw == null ? '' : raw).trim();
      if (trimmed !== '') {
        return { question_id: qid, answer: trimmed };
      }
      if (isAutoSubmit) {
        return { question_id: qid, answer: null };
      }
      return null;
    }).filter((r) => r && r.question_id > 0);

    S.isSubmitting = true;
    if (E.submitQuizBtn) {
      E.submitQuizBtn.disabled = true;
      E.submitQuizBtn.textContent = 'Submitting...';
    }

    try {
      await QuizAPI.submit(S.take.submissionId, {
        answers: questionsPayload,
        auto_submit: isAutoSubmit ? 1 : 0
      });
      const submissionRes = await QuizAPI.getSubmissionById(S.take.submissionId);
      const payload = submissionRes?.data || submissionRes || {};
      const questionsFromApi = Array.isArray(payload.questions) ? payload.questions : [];
      const answersFromApi = payload.answers && typeof payload.answers === 'object' ? payload.answers : {};
      const submission = Object.assign({}, payload);
      delete submission.questions;
      delete submission.answers;

      clearDraft(quizId);
      stopTimer();
      exitQuizFullscreen();

      renderResult({
        quiz: quiz,
        submission: submission,
        questions: questionsFromApi.length ? questionsFromApi : S.take.questions,
        answers: Object.keys(answersFromApi).length ? answersFromApi : S.take.answers,
      });

      toast('Quiz submitted successfully.', 'success');
      S.take = null;
      window.__LMS_QUIZ_ATTEMPT_ACTIVE__ = false;
      await refreshQuizAttempts(quiz);
    } catch (error) {
      toast(error?.message || 'Failed to submit quiz.', 'error');
    } finally {
      S.isSubmitting = false;
      if (E.submitQuizBtn) {
        E.submitQuizBtn.disabled = false;
        E.submitQuizBtn.textContent = 'Submit Quiz';
      }
    }
  }

  async function startQuiz(quiz, resumeSubmissionId) {
    if (!quiz) return;

    const state = getQuizState(quiz);
    const meta = getQuizMeta(quiz);
    const forcedSubmissionId = toNumber(resumeSubmissionId, 0);
    const resumableSubmissionId = forcedSubmissionId > 0
      ? forcedSubmissionId
      : toNumber(meta.inProgressSubmissionId, 0);

    if (!isQuizWindowOpen(quiz) && resumableSubmissionId <= 0) {
      toast(
        'This quiz is available. Start: ' + formatDateTime(quiz?.start_date)
          + '. Time Due: ' + formatDateTime(quiz?.end_date) + '.',
        'warning'
      );
      return;
    }
    if (state === 'locked') {
      toast('This quiz is locked and not activated yet.', 'warning');
      return;
    }
    if (meta.attemptsLeft <= 0 && resumableSubmissionId <= 0) {
      toast('Maximum attempts reached for this quiz.', 'warning');
      return;
    }

    enterQuizFullscreen();

    try {
      let submissionId = 0;
      let startPayload = {};

      if (resumableSubmissionId > 0) {
        submissionId = resumableSubmissionId;
      } else {
        const startRes = await QuizAPI.start(quizIdOf(quiz));
        startPayload = startRes?.data || startRes || {};
        submissionId = toNumber(startPayload.submission_id, 0);
      }

      if (!submissionId) {
        throw new Error('Unable to create quiz attempt.');
      }

      const qRes = await QuizAPI.getSubmissionQuestions(submissionId);
      const qPayload = qRes?.data || qRes || {};
      const questions = Array.isArray(qPayload.questions) ? qPayload.questions : [];

      if (!questions.length) {
        throw new Error('This quiz has no questions yet.');
      }

      S.take = {
        quiz: quiz,
        submissionId: submissionId,
        questions: questions,
        currentIndex: 0,
        answers: {},
        timeLeftSeconds: Math.max(60, toNumber(startPayload.duration_minutes, toNumber(quiz.duration_minutes, 1)) * 60),
        warned: false,
        preventBacktracking: Number(qPayload.prevent_backtracking || 0) === 1,
        allowPause: Number(qPayload.allow_pause || 0) === 1,
        perPage: Math.max(1, Math.min(100, toNumber(qPayload.questions_per_page, 1))),
      };
      window.__LMS_QUIZ_ATTEMPT_ACTIVE__ = true;

      // A locked attempt must never resume from a draft written by another
      // attempt: an old currentIndex could strand questions the student has
      // not seen yet and can no longer reach.
      const oldDraft = restoreDraft(quizIdOf(quiz));
      const draftIsUsable = oldDraft
        && (!S.take.preventBacktracking
          || toNumber(oldDraft.submissionId, 0) === Number(submissionId));
      if (draftIsUsable) {
        S.take.answers = oldDraft.answers && typeof oldDraft.answers === 'object' ? oldDraft.answers : {};
        if (Number.isFinite(oldDraft.currentIndex)) {
          S.take.currentIndex = Math.max(0, Math.min(questions.length - 1, Number(oldDraft.currentIndex)));
        }
        if (Number.isFinite(oldDraft.timeLeftSeconds)) {
          S.take.timeLeftSeconds = Math.max(0, Number(oldDraft.timeLeftSeconds));
        }
      }

      if (E.takeTitle) {
        E.takeTitle.textContent = 'Take Quiz: ' + String(quiz.title || ('Quiz #' + quizIdOf(quiz)));
      }

      await refreshSubmissionPolicy();
      if (S.take.preventBacktracking) {
        await advanceToPage(getPageStart(S.take.currentIndex));
      }
      updateTimerDisplay();
      openModal(E.takeModal);
      closeModal(E.detailModal);
      startTimer();
    } catch (error) {
      // A failed start must not leave a half-built attempt behind, or the
      // beforeunload pause guard would stay armed with no quiz on screen.
      S.take = null;
      window.__LMS_QUIZ_ATTEMPT_ACTIVE__ = false;
      exitQuizFullscreen();
      toast(error?.message || 'Failed to start quiz.', 'error');
    }
  }

  function bindEvents() {
    if (E.root?.dataset.bound === '1') return;

    E.searchInput?.addEventListener('input', () => {
      S.search = String(E.searchInput.value || '');
      applyFilters();
    });

    E.subjectFilter?.addEventListener('change', () => {
      S.subjectId = String(E.subjectFilter.value || '');
      applyFilters();
    });

    E.statusFilter?.addEventListener('change', () => {
      S.status = String(E.statusFilter.value || 'all');
      E.tabs?.querySelectorAll('.sq-tab').forEach((tab) => {
        tab.classList.toggle('active', String(tab.dataset.status || '') === S.status);
      });
      applyFilters();
    });

    E.refreshBtn?.addEventListener('click', () => {
      loadQuizzes().catch(() => {});
    });

    E.tabs?.addEventListener('click', (event) => {
      const tab = event.target.closest('.sq-tab');
      if (!tab) return;

      const status = String(tab.dataset.status || 'all');
      S.status = status;

      E.tabs.querySelectorAll('.sq-tab').forEach((el) => {
        el.classList.toggle('active', el === tab);
      });

      if (E.statusFilter) {
        E.statusFilter.value = status;
      }

      applyFilters();
    });

    E.list?.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-action]');
      if (!btn) return;

      const action = String(btn.dataset.action || '');
      const id = toNumber(btn.dataset.id, 0);
      const quiz = S.quizzes.find((q) => quizIdOf(q) === id);
      if (!quiz) return;

      S.selectedQuiz = quiz;

      if (action === 'details' || action === 'start') {
        openBriefing(quiz);
        return;
      }
    });

    E.attemptHistory?.addEventListener('click', (event) => {
        const btn = event.target.closest('button[data-action]');
      if (!btn) return;
        const action = String(btn.dataset.action || '');
      const submissionId = toNumber(btn.dataset.submissionId, 0);
      if (!submissionId) return;
        if (action === 'view-result') {
          openSubmissionResult(submissionId).catch(() => {});
          return;
        }
        if (action === 'continue-attempt') {
          if (!S.selectedQuiz) return;
          startQuiz(S.selectedQuiz, submissionId).catch(() => {});
        }
    });

    E.detailCloseBtn?.addEventListener('click', () => closeModal(E.detailModal));
    E.resultCloseBtn?.addEventListener('click', () => closeModal(E.resultModal));

    E.startQuizBtn?.addEventListener('click', () => {
      if (!S.selectedQuiz) return;
      const meta = getQuizMeta(S.selectedQuiz);
      const resumeId = toNumber(meta.inProgressSubmissionId, 0);
      startQuiz(S.selectedQuiz, resumeId > 0 ? resumeId : undefined).catch(() => {});
    });

    E.detailModal?.addEventListener('click', (event) => {
      if (event.target === E.detailModal) {
        closeModal(E.detailModal);
      }
    });

    E.resultModal?.addEventListener('click', (event) => {
      if (event.target === E.resultModal) {
        closeModal(E.resultModal);
      }
    });

    E.takeModal?.addEventListener('click', async (event) => {
      if (event.target !== E.takeModal || !S.take) return;

      if (!S.take.allowPause) {
        await showPopup('This quiz cannot be closed or paused until you submit it.', {
          title: 'Quiz cannot be paused',
          confirmText: 'Continue Quiz',
          showCancel: false,
        });
        return;
      }

      const shouldClose = await showPopup('Closing now will keep your draft locally. Close quiz attempt window?', {
        title: 'Close Quiz Attempt?',
        confirmText: 'Close',
        cancelText: 'Stay',
      });
      if (!shouldClose) return;
      saveDraft(false);
      stopTimer();
      exitQuizFullscreen();
      closeModal(E.takeModal);
      // Clear the active attempt so the beforeunload pause guard cannot leak
      // into the rest of the session after an allowed pause.
      S.take = null;
      window.__LMS_QUIZ_ATTEMPT_ACTIVE__ = false;
    });

    E.questionNav?.addEventListener('click', async (event) => {
      const btn = event.target.closest('button[data-q-index]');
      if (!btn || !S.take || btn.disabled) return;
      const idx = toNumber(btn.dataset.qIndex, 0);
      await refreshSubmissionPolicy();
      if (S.take.preventBacktracking) {
        renderQuestionNav();
        renderQuestionPage();
        return;
      }
      await goToQuestion(idx);
    });

    E.prevBtn?.addEventListener('click', async () => {
      if (!S.take || !E.prevBtn || E.prevBtn.disabled) return;
      await refreshSubmissionPolicy();
      if (S.take.preventBacktracking) {
        renderQuestionNav();
        renderQuestionPage();
        return;
      }
      await goToPrevPage();
    });

    E.nextBtn?.addEventListener('click', async () => {
      if (!S.take || !E.nextBtn || E.nextBtn.disabled) return;
      await refreshSubmissionPolicy();
      await goToNextPage();
    });

    E.saveDraftBtn?.addEventListener('click', () => saveDraft());
    E.submitQuizBtn?.addEventListener('click', () => {
      submitCurrentQuiz(false).catch(() => {});
    });

    // Register once for the lifetime of the window. SPA page reloads rebuild
    // the page DOM (clearing dataset.bound), so an unguarded addEventListener
    // here would stack duplicate beforeunload handlers on every visit.
    if (!window.__sqBeforeUnloadBound) {
      window.addEventListener('beforeunload', guardBeforeUnload);
      window.__sqBeforeUnloadBound = true;
    }

    E.root.dataset.bound = '1';
  }

  async function initQuizzesPage() {
    cacheElements();
    if (!E.root) return;
    bindEvents();
    await loadQuizzes();
  }

  document.addEventListener('page:loaded', function (event) {
    if (event?.detail?.page === 'quizzes') {
      initQuizzesPage().catch(() => {});
    }
  });
})();
