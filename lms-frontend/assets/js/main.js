
document.addEventListener('DOMContentLoaded', async () => {
    
 // Notification tabs
    document.querySelectorAll('.tab-btn').forEach(btn => {
        // console.log('Adding click listener to tab button:', btn);
        btn.addEventListener('click', (e) => {
            const tabName = e.currentTarget.dataset.tab;
            switchNotificationTab(tabName);
        });
    });



    // Mark all as read
    const markAllReadBtn = document.getElementById('markAllRead');
    if (markAllReadBtn) {
        markAllReadBtn.addEventListener('click', async () => {
            await markAllNotificationsAsRead();
        });
    }

    // Modal overlay click to close
    const modalOverlay = document.getElementById('modalOverlay');
    if (modalOverlay) {
        modalOverlay.addEventListener('click', (e) => {
            if (e.target === modalOverlay) {
                closeModal();
            }
        });
    }
    });

/**
 * Modal popup (alert/confirm) with Promise support.
 * Backward compatible: showModal(title, message, onConfirm)
 */
let __lmsModalResolver = null;
let __lmsModalMode = 'confirm';

function __lmsEnsureModalMarkup() {
    let overlay = document.getElementById('modalOverlay');
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = 'modalOverlay';
    overlay.className = 'modal-overlay';
    overlay.style.display = 'none';
    overlay.innerHTML = `
      <div class="modal-popup" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
        <div class="modal-header">
          <h3 id="modalTitle">Notice</h3>
          <button type="button" class="modal-close" id="modalCloseBtn" aria-label="Close">
            <i class="fas fa-times"></i>
          </button>
        </div>
        <div class="modal-body">
          <p id="modalMessage"></p>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn-secondary" id="modalCancelBtn">Cancel</button>
          <button type="button" class="btn-primary" id="modalConfirmBtn">OK</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    return overlay;
}

function __lmsResolveModal(result) {
    const resolver = __lmsModalResolver;
    __lmsModalResolver = null;
    if (typeof resolver === 'function') resolver(result);
}

function closeModal(result) {
    const overlay = document.getElementById('modalOverlay');
    if (overlay) {
        overlay.style.display = 'none';
        overlay.setAttribute('aria-hidden', 'true');
    }
    // For confirm modal, undefined close means cancel.
    if (__lmsModalResolver) {
        const resolved = (typeof result === 'boolean') ? result : (__lmsModalMode === 'alert' ? true : false);
        __lmsResolveModal(resolved);
    }
}

function showModal(title, message, onConfirm, options) {
    const opts = options || {};
    const mode = opts.mode === 'alert' ? 'alert' : 'confirm';
    const overlay = __lmsEnsureModalMarkup();
    const modalTitle = overlay.querySelector('#modalTitle');
    const modalMessage = overlay.querySelector('#modalMessage');
    const confirmBtn = overlay.querySelector('#modalConfirmBtn');
    const cancelBtn = overlay.querySelector('#modalCancelBtn');
    const closeBtn = overlay.querySelector('#modalCloseBtn');

    __lmsModalMode = mode;

    if (modalTitle) modalTitle.textContent = title || (mode === 'alert' ? 'Notice' : 'Confirm Action');
    if (modalMessage) modalMessage.innerHTML = message == null ? '' : String(message);
    overlay.style.display = 'flex';
    overlay.setAttribute('aria-hidden', 'false');

    if (confirmBtn) {
        const newConfirmBtn = confirmBtn.cloneNode(true);
        confirmBtn.parentNode.replaceChild(newConfirmBtn, confirmBtn);
        newConfirmBtn.textContent = opts.confirmText || (mode === 'alert' ? 'OK' : 'Confirm');
        newConfirmBtn.addEventListener('click', () => {
            const resolver = __lmsModalResolver;
            __lmsModalResolver = null;
            overlay.style.display = 'none';
            overlay.setAttribute('aria-hidden', 'true');
            if (typeof onConfirm === 'function') onConfirm();
            if (typeof resolver === 'function') resolver(true);
        });
    }

    const wireCancel = (btn, label) => {
        if (!btn) return;
        const newBtn = btn.cloneNode(true);
        btn.parentNode.replaceChild(newBtn, btn);
        if (label) newBtn.textContent = label;
        newBtn.style.display = mode === 'alert' ? 'none' : '';
        newBtn.addEventListener('click', () => {
            closeModal(mode === 'alert' ? true : false);
        });
    };

    wireCancel(cancelBtn, opts.cancelText || 'Cancel');
    if (closeBtn) {
        const newCloseBtn = closeBtn.cloneNode(true);
        closeBtn.parentNode.replaceChild(newCloseBtn, closeBtn);
        newCloseBtn.style.display = '';
        newCloseBtn.addEventListener('click', () => closeModal(mode === 'alert' ? true : false));
    }

    return new Promise((resolve) => {
        __lmsModalResolver = resolve;
    });
}

function showConfirmModal(messageOrOptions, maybeTitle) {
    const opts = (messageOrOptions && typeof messageOrOptions === 'object' && !Array.isArray(messageOrOptions))
        ? messageOrOptions
        : { title: maybeTitle || 'Confirm Action', message: messageOrOptions };
    return showModal(opts.title || 'Confirm Action', opts.message || 'Are you sure?', opts.onConfirm || null, {
        mode: 'confirm',
        confirmText: opts.confirmText || 'Confirm',
        cancelText: opts.cancelText || 'Cancel'
    });
}

function showAlertModal(messageOrOptions, maybeTitle) {
    const opts = (messageOrOptions && typeof messageOrOptions === 'object' && !Array.isArray(messageOrOptions))
        ? messageOrOptions
        : { title: maybeTitle || 'Notice', message: messageOrOptions };
    return showModal(opts.title || 'Notice', opts.message || '', opts.onOk || opts.onConfirm || null, {
        mode: 'alert',
        confirmText: opts.okText || opts.confirmText || 'OK'
    }).then(() => undefined);
}

if (typeof window !== 'undefined') {
    window.showModal = showModal;
    window.closeModal = closeModal;
    window.showConfirmModal = showConfirmModal;
    window.showAlertModal = showAlertModal;
}


/**
 * Show toast notification
 */
function showToast(message, type = 'success') {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    
    const icons = {
        success: 'fa-check-circle',
        error: 'fa-exclamation-circle',
        warning: 'fa-exclamation-triangle',
        info: 'fa-info-circle'
    };
    
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `
        <i class="fas ${icons[type]} toast-icon"></i>
        <span class="toast-message">${message}</span>
        <button class="toast-close" onclick="this.parentElement.remove()">
            <i class="fas fa-times"></i>
        </button>
    `;
    
    container.appendChild(toast);
    
    // Auto remove after 4 seconds
    setTimeout(() => {
        toast.classList.add('fade-out');
        setTimeout(() => toast.remove(), 300);
    }, 4000);
}


/**
 * Show notification (alias for showToast)
 */
function showNotification(message, type = 'success') {
    showToast(message, type);
}

/**
 * Temporarily put a button into a visible busy state.
 * Returns a one-shot restore function so callers can use it in finally blocks.
 */
function setButtonLoading(button, busyLabel, options) {
    if (!button) {
        return function () {};
    }

    const settings = options || {};
    if (button.dataset.loading === 'true') {
        return function () {};
    }

    const originalHtml = button.innerHTML;
    const originalDisabled = button.disabled;
    const originalAriaBusy = button.getAttribute('aria-busy');

    button.dataset.loading = 'true';
    button.classList.add('is-busy');
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = '';

    if (settings.spinner !== false) {
        const spinner = document.createElement('i');
        spinner.className = 'fas fa-spinner fa-spin';
        spinner.setAttribute('aria-hidden', 'true');
        button.appendChild(spinner);
        button.appendChild(document.createTextNode(' '));
    }
    button.appendChild(document.createTextNode(String(busyLabel || 'Working...')));

    let restored = false;
    return function restoreButton() {
        if (restored) {
            return;
        }
        restored = true;

        button.innerHTML = originalHtml;
        button.disabled = originalDisabled;
        if (originalAriaBusy === null) {
            button.removeAttribute('aria-busy');
        } else {
            button.setAttribute('aria-busy', originalAriaBusy);
        }
        button.classList.remove('is-busy');
        delete button.dataset.loading;
    };
}

/**
 * Run an async task with a busy button and always restore the button.
 */
async function withButtonLoading(button, busyLabel, task, options) {
    const restoreButton = setButtonLoading(button, busyLabel, options);
    try {
        return await task();
    } finally {
        restoreButton();
    }
}

if (typeof window !== 'undefined') {
    window.setButtonLoading = setButtonLoading;
    window.withButtonLoading = withButtonLoading;
}

 // Notification bell toggle
    const notificationBell = document.getElementById('notificationBell');
    const notificationDropdown = document.getElementById('notificationDropdown');
    
    if (notificationBell && notificationDropdown) {
        notificationBell.addEventListener('click', (e) => {
            e.stopPropagation();
            const isVisible = notificationDropdown.style.display === 'block';
            notificationDropdown.style.display = isVisible ? 'none' : 'block';
        });

        // Close dropdown when clicking outside
        document.addEventListener('click', (e) => {
            if (!notificationDropdown.contains(e.target) && e.target !== notificationBell) {
                notificationDropdown.style.display = 'none';
            }
        });
    }

/* ============================================
   Notification Functions
============================================ */

/**
 * Load notifications summary
 */
async function loadNotifications() {
    try {
        const response = await NotificationAPI.getSummary();
        
        if (response && response.data) {
            const summary = response.data;
            
            // Update badge
            updateNotificationBadge(summary.total_unread);
            
            // Update tab counts
            document.getElementById('notifCount').textContent = summary.notifications_unread;
            document.getElementById('msgCount').textContent = summary.messages_unread;
            
            // Update lists
            updateNotificationsList(summary.recent_notifications);
            updateMessagesList(summary.recent_messages);
        }
    } catch (error) {
        console.error('Failed to load notifications:', error);
    }
}

/**
 * Update notification badge
 */
function updateNotificationBadge(count) {
    const badge = document.getElementById('notificationBadge');
    if (!badge) return;
    
    if (count > 0) {
        badge.textContent = count > 99 ? '99+' : count;
        badge.style.display = 'flex';
    } else {
        badge.style.display = 'none';
    }
}

/**
 * Update notifications list
 */
function updateNotificationsList(notifications) {
    const listContainer = document.getElementById('notificationsList');
    if (!listContainer) return;
    
    if (!notifications || notifications.length === 0) {
        listContainer.innerHTML = '<p class=\"no-notifications\">No new notifications</p>';
        return;
    }
    
    listContainer.innerHTML = notifications.map(notif => `
        <div class=\"notification-item ${notif.is_read ? '' : 'unread'}\" 
             data-id=\"${notif.notification_id}\"
             data-link=\"${escapeHtml(notif.link || '')}\"
             onclick=\"handleNotificationClick(${notif.notification_id}, this.dataset.link || '')\">
            <div class=\"notification-item-header\">
                <h5 class=\"notification-title\">${escapeHtml(notif.title)}</h5>
                <span class=\"notification-time\">${formatTimeAgo(notif.created_at)}</span>
            </div>
            <p class=\"notification-message\">${escapeHtml(notif.message || '')}</p>
            ${notif.link ? '<p class=\"notification-message\" style=\"margin-top:6px;color:#2563eb;font-weight:600;\">Open reported chat</p>' : ''}
        </div>
    `).join('');
}

/**
 * Update messages list
 */
function updateMessagesList(messages) {
    const listContainer = document.getElementById('messagesList');
    if (!listContainer) return;
    
    if (!messages || messages.length === 0) {
        listContainer.innerHTML = '<p class=\"no-notifications\">No new messages</p>';
        return;
    }
    
    listContainer.innerHTML = messages.map(msg => `
        <div class=\"notification-item ${msg.is_read ? '' : 'unread'}\" 
             data-id=\"${msg.message_id}\">
            <div class=\"notification-item-header\">
                <h5 class=\"notification-title\">${escapeHtml(msg.sender_name)}</h5>
                <span class=\"notification-time\">${formatTimeAgo(msg.sent_at)}</span>
            </div>
            <p class=\"notification-message\">${escapeHtml(msg.subject || msg.message_text || '')}</p>
        </div>
    `).join('');
}

/**
 * Switch notification tab
 */
function switchNotificationTab(tabName) {
    // Update tab buttons
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.classList.remove('active');
        if (btn.dataset.tab === tabName) {
            btn.classList.add('active');
        }
    });
    
    // Update tab content
    document.querySelectorAll('.tab-content').forEach(content => {
        content.classList.remove('active');
    });
    
    const targetTab = tabName === 'notifications' ? 'notificationsTab' : 'messagesTab';
    document.getElementById(targetTab)?.classList.add('active');
}

/**
 * Mark notification as read
 */
async function markNotificationAsRead(id) {
    try {
        await NotificationAPI.markAsRead(id);
        await loadNotifications();
    } catch (error) {
        console.error('Failed to mark notification as read:', error);
    }
}

/**
 * Mark all notifications as read
 */
async function markAllNotificationsAsRead() {
    try {
        await NotificationAPI.markAllAsRead();
        await loadNotifications();
        showToast('All notifications marked as read', 'success');
    } catch (error) {
        console.error('Failed to mark all as read:', error);
        showToast('Failed to mark notifications as read', 'error');
    }
}

/**
 * Format time ago
 */
function formatTimeAgo(datetime) {
    const now = new Date();
    const then = new Date(datetime);
    const seconds = Math.floor((now - then) / 1000);
    
    if (seconds < 60) return 'Just now';
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;
    return then.toLocaleDateString();
}

/**
 * Escape HTML to prevent XSS
 */
function escapeHtml(text) {
    const map = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;'
    };
    return text.replace(/[&<>"']/g, m => map[m]);
}




