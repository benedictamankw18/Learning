/**
 * Shared Active Sessions panel controller (used by all role profile pages).
 * Renders /api/auth/sessions and wires per-session / bulk revocation.
 */
(function () {
  'use strict';

  function esc(value) {
    return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function fmtRelative(value) {
    if (!value) return '—';
    try {
      const diff = Date.now() - new Date(value).getTime();
      const mins = Math.floor(diff / 60000);
      if (mins < 1) return 'Just now';
      if (mins < 60) return `${mins}m ago`;
      const hours = Math.floor(mins / 60);
      if (hours < 24) return `${hours}h ago`;
      const days = Math.floor(hours / 24);
      if (days < 7) return `${days}d ago`;
      return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    } catch (_) {
      return String(value);
    }
  }

  function iconFor(label) {
    return /android|ios|iphone|ipad|mobile|phone/i.test(String(label || ''))
      ? 'fa-mobile-alt'
      : 'fa-desktop';
  }

  function toast(message, type) {
    if (typeof window.showToast === 'function') {
      window.showToast(message, type || 'success');
      return;
    }
    let el = document.getElementById('_sessionsToast');
    if (!el) {
      el = document.createElement('div');
      el.id = '_sessionsToast';
      el.style.cssText = 'position:fixed;top:72px;right:24px;z-index:9999;padding:12px 20px;border-radius:8px;font-size:14px;font-weight:500;box-shadow:0 4px 12px rgba(0,0,0,.2);transition:opacity .3s';
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.style.background = type === 'error' ? '#ef4444' : '#10b981';
    el.style.color = '#fff';
    el.style.opacity = '1';
    clearTimeout(el._tid);
    el._tid = setTimeout(() => { el.style.opacity = '0'; }, 3500);
  }

  function confirmAction(message, title) {
    if (typeof window.showConfirmModal === 'function') {
      return Promise.resolve(window.showConfirmModal({ title: title || 'Confirm Action', message: message }));
    }
    if (typeof window.showConfirm === 'function') {
      return Promise.resolve(window.showConfirm(message, title));
    }
    if (typeof window.showModal === 'function') {
      return new Promise((resolve) => {
        window.showModal(title || 'Confirm Action', message, () => resolve(true));
        // Fallback: if modal is dismissed without confirm, closeModal resolves false in our implementation.
      });
    }
    return Promise.resolve(false);
  }

  function buildRow(session) {
    const device = session.device_name || '—';
    const icon = iconFor(device || session.user_agent);
    if (session.is_current) {
      return `<div class="session-item current current-session">
        <div class="session-icon"><i class="fas ${icon}"></i></div>
        <div class="session-details">
          <h4>Current Session</h4>
          <p>${esc(device)}</p>
          <span class="session-time">Active now</span>
        </div>
        <span class="session-badge">Current</span>
      </div>`;
    }
    return `<div class="session-item" data-session-id="${Number(session.id)}">
      <div class="session-icon"><i class="fas ${icon}"></i></div>
      <div class="session-details">
        <h4>${esc(device)}</h4>
        <p>${esc(session.ip_address || '—')}</p>
        <span class="session-time">${esc(fmtRelative(session.created_at))}</span>
      </div>
      <button class="btn-revoke-session" type="button" data-session-id="${Number(session.id)}">
        <i class="fas fa-sign-out-alt"></i> Sign Out
      </button>
    </div>`;
  }

  function fallbackRow() {
    return `<div class="session-item current current-session">
      <div class="session-icon"><i class="fas fa-desktop"></i></div>
      <div class="session-details">
        <h4>Current Session</h4>
        <p>&mdash;</p>
        <span class="session-time">Active now</span>
      </div>
      <span class="session-badge">Current</span>
    </div>`;
  }

  async function render() {
    const list = document.querySelector('.sessions-list');
    if (!list) return;

    if (typeof AuthAPI === 'undefined') {
      list.innerHTML = fallbackRow();
      return;
    }

    try {
      const response = await AuthAPI.getSessions();
      const data = response && response.data ? response.data : response;
      const sessions = Array.isArray(data && data.sessions) ? data.sessions : [];
      if (!sessions.length) {
        list.innerHTML = fallbackRow();
        return;
      }
      list.innerHTML = sessions.map(buildRow).join('');
    } catch (_) {
      if (!list.querySelector('.session-item')) {
        list.innerHTML = fallbackRow();
      }
    }
  }

  async function init() {
    const list = document.querySelector('.sessions-list');
    if (!list) return;
    await render();

    if (list.dataset.bound === '1') return;
    list.dataset.bound = '1';

    list.addEventListener('click', async function (e) {
      const btn = e.target.closest('.btn-revoke-session');
      if (!btn || typeof AuthAPI === 'undefined') return;
      const id = Number(btn.getAttribute('data-session-id'));
      if (!id) return;
      const item = btn.closest('.session-item');
      const name = item?.querySelector('h4')?.textContent || 'this device';
      if (!await confirmAction(`Sign out of "${name}"?`, 'Revoke Session')) return;
      try {
        await AuthAPI.revokeSession(id);
        item?.remove();
        toast('Session revoked.');
      } catch (err) {
        toast(err?.message || 'Failed to revoke session.', 'error');
        await render();
      }
    });

    const revokeAll = document.querySelector('.btn-revoke-all');
    if (revokeAll && !revokeAll.dataset.bound) {
      revokeAll.dataset.bound = '1';
      revokeAll.addEventListener('click', async () => {
        if (!await confirmAction('Sign out from all other devices?', 'Sign Out Everywhere')) return;
        if (typeof AuthAPI === 'undefined') return;
        try {
          const response = await AuthAPI.revokeOtherSessions();
          const data = response && response.data ? response.data : response;
          document.querySelectorAll('.sessions-list .session-item:not(.current)').forEach(el => el.remove());
          toast(`All other sessions terminated${data && data.revoked ? ` (${data.revoked})` : ''}.`);
        } catch (err) {
          toast(err?.message || 'Failed to sign out other sessions.', 'error');
        }
      });
    }
  }

  window.LMSActiveSessions = { init: init, render: render };
})();
