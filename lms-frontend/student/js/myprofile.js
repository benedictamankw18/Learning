/**
 * student/js/myprofile.js
 * Handles the student My Profile page (SPA fragment: student/page/myprofile.html).
 * Loaded once by student/dashboard.html; initialised on page:loaded event.
 */
(function () {
  'use strict';

  const PREF_KEY = 'lms_student_prefs';

  // ── DOM helpers ──────────────────────────────────────────────────────────────
  function val(id) {
    const el = document.getElementById(id);
    if (!el) return '';
    return (el.tagName === 'SELECT' || el.type === 'checkbox') ? el.value : el.value.trim();
  }

  function setVal(id, v) {
    const el = document.getElementById(id);
    if (!el) return;
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      el.value = v ?? '';
    } else if (el.tagName === 'SELECT') {
      const opt = [...el.options].find(o => o.value === String(v ?? ''));
      if (opt) opt.selected = true;
    }
  }

  function setText(id, v) {
    const el = document.getElementById(id);
    if (el) el.textContent = v ?? '';
  }

  function esc(s) {
    return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  function fmtDate(d) {
    if (!d) return '—';
    try { return new Date(d).toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric' }); }
    catch (_) { return d; }
  }

  function fmtRelTime(d) {
    if (!d) return '—';
    try {
      const diff = Date.now() - new Date(d).getTime();
      const m = Math.floor(diff / 60000);
      if (m < 1)  return 'Just now';
      if (m < 60) return `${m}m ago`;
      const h = Math.floor(m / 60);
      if (h < 24) return `${h}h ago`;
      return fmtDate(d);
    } catch (_) { return d; }
  }

  function capitalize(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; }

  // ── Toast / Confirm ──────────────────────────────────────────────────────────
  function showToast(message, type = 'success') {
    if (typeof window.showToast === 'function') { window.showToast(message, type); return; }
    const c = document.getElementById('toastContainer');
    if (!c) return;
    const t = document.createElement('div');
    t.className = `toast toast-${type}`;
    t.textContent = message;
    c.appendChild(t);
    setTimeout(() => t.remove(), 4000);
  }

  function setBtnLoading(btn, loading) {
    if (!btn) return;
    if (loading) {
      btn._orig = btn.innerHTML;
      btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saving…';
      btn.disabled = true;
    } else {
      if (btn._orig) btn.innerHTML = btn._orig;
      btn.disabled = false;
    }
  }

  function showConfirm(message, title) {
    if (!document.getElementById('_lmsPopupCSS')) {
      const s = document.createElement('style');
      s.id = '_lmsPopupCSS';
      s.textContent = '#_lmsConfirm [data-role=confirm]:hover{background:#047857!important}#_lmsConfirm [data-role=cancel]:hover{background:#f1f5f9!important}#_lmsConfirm{animation:_lmsIn .18s ease}@keyframes _lmsIn{from{opacity:0;transform:scale(.95)}to{opacity:1;transform:scale(1)}}';
      document.head.appendChild(s);
    }
    return new Promise(resolve => {
      const old = document.getElementById('_lmsConfirm');
      if (old) old.remove();
      const overlay = document.createElement('div');
      overlay.id = '_lmsConfirm';
      overlay.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,.5);backdrop-filter:blur(3px)';
      overlay.innerHTML = `<div style='background:#fff;border-radius:14px;padding:32px 28px;max-width:400px;width:90%;box-shadow:0 24px 64px rgba(0,0,0,.25);font-family:inherit'><h3 style='margin:0 0 10px;font-size:16px;font-weight:700;color:#0f172a'>${esc(title || 'Confirm')}</h3><p style='margin:0 0 28px;font-size:14px;color:#475569;line-height:1.6'>${esc(message)}</p><div style='display:flex;gap:10px;justify-content:flex-end'><button data-role='cancel' style='padding:9px 20px;border-radius:8px;border:1.5px solid #cbd5e1;background:#fff;font-size:13px;font-weight:600;cursor:pointer;color:#64748b;transition:background .15s'>Cancel</button><button data-role='confirm' style='padding:9px 20px;border-radius:8px;border:none;background:#059669;color:#fff;font-size:13px;font-weight:600;cursor:pointer;box-shadow:0 2px 8px rgba(5,150,105,.3);transition:background .15s'>Confirm</button></div></div>`;
      document.body.appendChild(overlay);
      const done = v => { overlay.remove(); resolve(v); };
      overlay.querySelector('[data-role=confirm]').addEventListener('click', () => done(true));
      overlay.querySelector('[data-role=cancel]').addEventListener('click', () => done(false));
      overlay.addEventListener('click', e => { if (e.target === overlay) done(false); });
    });
  }

  // ── Tab switching ────────────────────────────────────────────────────────────
  function setupTabs() {
    const allBtns   = document.querySelectorAll('.profile-tab, .psnav-item');
    const allPanels = document.querySelectorAll('.profile-panel');

    allBtns.forEach(btn => {
      btn.addEventListener('click', function () {
        const tab = this.dataset.tab;
        allBtns.forEach(b => b.classList.remove('active'));
        allPanels.forEach(p => p.classList.remove('active'));
        document.querySelectorAll(`[data-tab="${tab}"]`).forEach(b => b.classList.add('active'));
        const panel = document.getElementById(`${tab}-tab`);
        if (panel) panel.classList.add('active');

        if (tab === 'activity') loadActivityLog(false);
        if (tab === 'courses')  loadCourses();
      });
    });
  }

  // ── Password toggles ─────────────────────────────────────────────────────────
  function setupPasswordToggles() {
    document.querySelectorAll('.btn-toggle-password').forEach(btn => {
      btn.addEventListener('click', function () {
        const input = document.getElementById(this.dataset.target);
        if (!input) return;
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        this.querySelector('i').className = show ? 'fas fa-eye-slash' : 'fas fa-eye';
      });
    });
  }

  // ── Load Profile ─────────────────────────────────────────────────────────────
  let _user = null;

  async function loadProfile() {
    try {
      const res = await API.get(API_ENDPOINTS.AUTH_ME);
      _user = res.data || res;
      populateForm(_user);
      populateSidebar(_user);
      loadQuickStats();
      loadPreferences();
    } catch (err) {
      showToast(err.message || 'Failed to load profile.', 'error');
    }
  }

  function populateSidebar(u) {
    const name = [capitalize(u.title), u.last_name, u.first_name].filter(Boolean).join(' ') || u.username || '—';
    setText('profileName', name);

    const roleEl = document.querySelector('#profileRole span');
    if (roleEl) roleEl.textContent = capitalize(Array.isArray(u.roles) ? (u.roles[0] || 'Student') : 'Student');

    const emailLine = document.querySelector('#profileEmailLine span');
    if (emailLine) emailLine.textContent = u.email || '—';

    const enrolled = document.querySelector('.meta-enrolled');
    if (enrolled) enrolled.textContent = 'Enrolled ' + (u.enrollment_date ? fmtDate(u.enrollment_date) : fmtDate(u.created_at));

    const lastLogin = document.querySelector('.meta-last-login');
    if (lastLogin) lastLogin.textContent = 'Last login: ' + fmtDate(u.last_login_at || u.updated_at);

    const studentIdEl = document.querySelector('.meta-student-id');
    if (studentIdEl) studentIdEl.textContent = 'Student ID: ' + (u.student_id_number || u.username || '—');

    const img = document.getElementById('profileImage');
    if (img && u.profile_photo) {
      try {
        img.dataset.userPhoto = '1';
        img.src = (typeof API_BASE_URL !== 'undefined' ? API_BASE_URL : '') + u.profile_photo;
      } catch (_) {}
    }
  }

  function populateForm(u) {
    // Basic info
    setVal('first-name', u.first_name);
    setVal('last-name',  u.last_name);
    setVal('title',      u.title);
    setVal('gender',     u.gender);
    setVal('dob',        u.date_of_birth ? u.date_of_birth.substring(0, 10) : '');
    setVal('phone',      u.phone_number);

    // Contact
    setVal('email',     u.email);
    setVal('alt-email', u.alternative_email || '');
    setVal('address',   u.address);
    setVal('city',      u.city);
    setVal('region',    u.region);

    // Academic (readonly)
    setVal('student-id',      u.student_id_number || '');
    setVal('enrollment-date', u.enrollment_date ? fmtDate(u.enrollment_date) : '');
    setVal('class-name',      u.class_name || '');
    setVal('program-name',    u.student_program || '');
    setVal('student-status',  u.student_status ? capitalize(u.student_status) : (u.is_active ? 'Active' : 'Inactive'));

    // Parent / Guardian
    setVal('parent-name',        u.parent_name || '');
    setVal('parent-phone',       u.parent_phone || '');
    setVal('parent-email',       u.parent_email || '');
    setVal('emergency-contact',  u.emergency_contact || '');
  }

  // ── Save Personal Info ────────────────────────────────────────────────────────
  async function savePersonalInfo() {
    if (!_user) return;
    const btn = document.querySelector('#personal-tab .btn-save-profile');
    setBtnLoading(btn, true);
    try {
      const data = {
        first_name:        val('first-name'),
        last_name:         val('last-name'),
        title:             val('title'),
        gender:            val('gender'),
        date_of_birth:     val('dob') || null,
        phone_number:      val('phone') || null,
        address:           val('address') || null,
        city:              val('city') || null,
        region:            val('region') || null,
        // students table fields
        parent_name:       val('parent-name') || null,
        parent_phone:      val('parent-phone') || null,
        parent_email:      val('parent-email') || null,
        emergency_contact: val('emergency-contact') || null,
        alternative_email: val('alt-email') || null,
      };
      await API.put(API_ENDPOINTS.USER_BY_ID(_user.uuid), data);
      const res = await API.get(API_ENDPOINTS.AUTH_ME);
      _user = res.data || res;
      populateForm(_user);
      populateSidebar(_user);
      showToast('Personal information saved successfully.');
    } catch (err) {
      showToast(err.message || 'Failed to save personal information.', 'error');
    } finally {
      setBtnLoading(btn, false);
    }
  }

  // ── Change Password ───────────────────────────────────────────────────────────
  async function changePassword() {
    const currentPw = val('current-password');
    const newPw     = val('new-password');
    const confirmPw = val('confirm-password');

    if (!currentPw || !newPw || !confirmPw) {
      showToast('Please fill in all password fields.', 'error'); return;
    }
    if (newPw !== confirmPw) {
      showToast('New passwords do not match.', 'error'); return;
    }
    if (newPw.length < 8) {
      showToast('Password must be at least 8 characters.', 'error'); return;
    }
    if (!/[A-Za-z]/.test(newPw) || !/[0-9]/.test(newPw)) {
      showToast('Password must contain at least one letter and one number.', 'error'); return;
    }

    const btn = document.querySelector('.btn-update-password');
    setBtnLoading(btn, true);
    try {
      await API.post(API_ENDPOINTS.AUTH_CHANGE_PASSWORD, {
        current_password: currentPw,
        new_password:     newPw,
      });
      document.getElementById('current-password').value = '';
      document.getElementById('new-password').value     = '';
      document.getElementById('confirm-password').value = '';
      showToast('Password changed successfully.');
    } catch (err) {
      showToast(err.message || 'Failed to change password.', 'error');
    } finally {
      setBtnLoading(btn, false);
    }
  }

  // ── Profile Photo Upload ──────────────────────────────────────────────────────
  function setupPhotoUpload() {
    const btn = document.getElementById('changePhotoBtn');
    if (!btn) return;
    btn.addEventListener('click', () => {
      const input = document.createElement('input');
      input.type   = 'file';
      input.accept = 'image/png,image/jpeg,image/jpg,image/webp';
      input.addEventListener('change', e => {
        const file = e.target.files[0];
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) { showToast('Photo must be under 5 MB.', 'error'); return; }
        const reader = new FileReader();
        reader.onload = ev => {
          const img = document.getElementById('profileImage');
          if (img) {
            img.dataset.userPhoto = '1';
            img.src = ev.target.result;
          }
        };
        reader.readAsDataURL(file);
        uploadPhoto(file);
      });
      input.click();
    });
  }

  async function uploadPhoto(file) {
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('category', 'profiles');

      const json = await FileAPI.upload(formData);

      const url = (json.data || json).url;
      if (!url) throw new Error('No URL in upload response');

      if (_user) {
        try { await API.put(API_ENDPOINTS.USER_BY_ID(_user.uuid), { profile_photo: url }); } catch (_) {}
        try { localStorage.setItem(`lms_photo_${_user.uuid}`, (API_BASE_URL || '') + url); } catch (_) {}
        try {
          _user.profile_photo = url;
          if (window.Auth && typeof Auth.saveUser === 'function') Auth.saveUser(_user);
        } catch (_) {}
        try {
          const headerImg = document.getElementById('userAvatarImg');
          const headerInitials = document.getElementById('userInitials');
          const headerAvatar = document.getElementById('userAvatar');
          const base = (typeof API_BASE_URL !== 'undefined' && API_BASE_URL) ? API_BASE_URL.replace(/\/+$/,'') : '';
          const photoUrl = /^https?:\/\//i.test(url) ? url : (base + (url.startsWith('/') ? '' : '/') + url);
          if (headerImg) {
            headerImg.dataset.userPhoto = '1';
            headerImg.style.objectFit = 'cover';
            headerImg.src = photoUrl;
            headerImg.style.display = 'block';
          }
          if (headerInitials) headerInitials.style.display = 'none';
          if (headerAvatar && headerAvatar.style) headerAvatar.style.background = 'transparent';
        } catch (_) {}
      }
      showToast('Profile photo updated.');
    } catch (err) {
      showToast(err.message || 'Photo upload failed.', 'error');
    }
  }

  // ── Quick Stats ───────────────────────────────────────────────────────────────
  async function loadQuickStats() {
    if (!_user) return;
    try {
      const statsRes = await API.get(API_ENDPOINTS.STUDENT_STATS);
      const stats    = statsRes.data || statsRes;

      const sCourses = document.querySelector('.quick-stat-courses');
      if (sCourses) sCourses.textContent = stats.enrolled_courses ?? '—';

      const sPending = document.querySelector('.quick-stat-pending');
      if (sPending) sPending.textContent = stats.pending_assignments ?? '—';

      const sAttendance = document.querySelector('.quick-stat-attendance');
      if (sAttendance) {
        const rate = stats.attendance_rate;
        sAttendance.textContent = (rate !== null && rate !== undefined) ? Math.round(rate) + '%' : '—';
      }
    } catch (_) { /* stats are decorative */ }
  }

  // ── Enrolled Courses (courses-tab) ───────────────────────────────────────────
  let _coursesLoaded = false;

  async function loadCourses() {
    if (_coursesLoaded) return;
    if (!_user) return;

    const loading = document.getElementById('subjects-loading');
    const list    = document.getElementById('subjects-list');
    const empty   = document.getElementById('subjects-empty');
    const tbody   = document.getElementById('subjects-tbody');
    if (!tbody) return;

    try {
      const uuid = _user.student_uuid || _user.uuid;
      const res = await API.get(API_ENDPOINTS.STUDENT_COURSES(uuid));
      const courses = Array.isArray(res.data) ? res.data : (Array.isArray(res) ? res : []);

      if (loading) loading.style.display = 'none';

      if (courses.length === 0) {
        if (empty) empty.style.display = 'flex';
        return;
      }

      tbody.innerHTML = courses.map(c => {
        const teacher = [c.teacher_first_name, c.teacher_last_name].filter(Boolean).join(' ') || '—';
        const status  = c.enrollment_status || c.status || '—';
        const statusColor = status === 'active' ? '#10b981' : (status === 'completed' ? '#3b82f6' : '#9ca3af');
        return `<tr>
          <td><strong>${esc(c.subject_name || '—')}</strong></td>
          <td><span style="font-family:monospace;font-size:.85em">${esc(c.subject_code || '—')}</span></td>
          <td>${esc(c.class_name || '—')}</td>
          <td>${esc(teacher)}</td>
          <td><span style="color:${statusColor};font-weight:600;text-transform:capitalize">${esc(status)}</span></td>
        </tr>`;
      }).join('');

      if (list) list.style.display = '';
      _coursesLoaded = true;
    } catch (_) {
      if (loading) loading.style.display = 'none';
      if (empty)   empty.style.display   = 'flex';
    }
  }

  // ── Activity Log ─────────────────────────────────────────────────────────────
  let _activityPage     = 1;
  let _activityType     = 'all';
  let _activityDateFrom = '';
  let _activityDateTo   = '';
  let _activityUserItems = [];

  async function loadActivityLog(append) {
    const timeline = document.querySelector('.activity-timeline');
    if (!timeline) return;

    if (!append) {
      _activityPage = 1;
      _activityUserItems = [];
      timeline.innerHTML = '<div class="activity-loading"><i class="fas fa-circle-notch fa-spin"></i><span>Loading activity&hellip;</span></div>';
    }

    try {
      const params = new URLSearchParams({ page: _activityPage, limit: 20 });
      if (_activityType && _activityType !== 'all') params.set('activity_type', _activityType);
      if (_activityDateFrom) params.set('start_date', _activityDateFrom);
      if (_activityDateTo)   params.set('end_date',   _activityDateTo);

      let studentResponse = null;
      let studentError = null;
      try {
        studentResponse = await API.get(API_ENDPOINTS.STUDENT_ACTIVITY + '?' + params.toString());
      } catch (err) {
        studentError = err;
      }

      const data = studentResponse ? (studentResponse.data || studentResponse) : {};
      const studentItems = Array.isArray(data.activities) ? data.activities : (Array.isArray(data) ? data : []);
      const pagination = data.pagination || {};
      let userActivityError = null;

      if (!append && _user && _user.uuid) {
        try {
          const response = await API.get(API_ENDPOINTS.USER_ACTIVITY(_user.uuid));
          const rows = Array.isArray(response.data) ? response.data : [];
          _activityUserItems = rows
            .filter(matchesCurrentActivityFilter)
            .filter(matchesActivityDateRange)
            .map(normalizeUserActivity);
        } catch (err) {
          userActivityError = err;
        }
      }

      const items = (append ? studentItems : studentItems.concat(_activityUserItems))
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

      const iconMap = {
        login:              { bg: '#10b981', icon: 'fa-sign-in-alt' },
        logout:             { bg: '#6b7280', icon: 'fa-sign-out-alt' },
        api_access:         { bg: '#9ca3af', icon: 'fa-plug' },
        assignment_submit:  { bg: '#3b82f6', icon: 'fa-paper-plane' },
        grade_view:         { bg: '#d4af37', icon: 'fa-star' },
        create:             { bg: '#3b82f6', icon: 'fa-plus-circle' },
        update:             { bg: '#8b5cf6', icon: 'fa-edit' },
        delete:             { bg: '#ef4444', icon: 'fa-trash-alt' },
        password_changed:   { bg: '#f59e0b', icon: 'fa-key' },
      };

      if (!append) {
        if (items.length === 0) {
          const error = studentError || userActivityError;
          timeline.innerHTML = error
            ? '<div class="activity-loading"><i class="fas fa-exclamation-circle"></i><span>Failed to load activity: ' + esc(error.message || 'Request failed.') + '</span></div>'
            : '<div class="activity-loading"><i class="fas fa-inbox"></i><span>No activity found.</span></div>';
          const lb = document.querySelector('.btn-load-more');
          if (lb) lb.style.display = 'none';
          return;
        }
        timeline.innerHTML = '';
      }

      const html = items.map(item => {
        const type = (item.activity_type || '').toLowerCase();
        const ic   = iconMap[type] || { bg: '#9ca3af', icon: 'fa-circle' };
        const desc = esc(item.description || item.activity_type || 'System activity');
        const sub  = item.entity_type
          ? esc(item.entity_type.replace(/_/g, ' ') + (item.entity_id ? ' #' + item.entity_id : ''))
          : esc(item.ip_address || '');
        const time = fmtRelTime(item.created_at);
        const sev  = item.severity === 'critical'
          ? ' style="border-left:3px solid #ef4444"'
          : (item.severity === 'warning' ? ' style="border-left:3px solid #f59e0b"' : '');
        return `<div class="activity-item"${sev}><div class="activity-dot" style="background:${ic.bg}"><i class="fas ${ic.icon}"></i></div><div class="activity-content"><strong>${desc}</strong>${sub ? `<p>${sub}</p>` : ''}<p class="activity-time">${time}</p></div></div>`;
      }).join('');
      timeline.insertAdjacentHTML('beforeend', html);

      if (!append && (studentError || userActivityError)) {
        const errors = [];
        if (studentError) errors.push('Student activity could not be loaded.');
        if (userActivityError) errors.push('Account activity could not be loaded.');
        timeline.insertAdjacentHTML(
          'beforeend',
          '<p class="activity-time">' + esc(errors.join(' ')) + '</p>'
        );
      }

      const lb = document.querySelector('.btn-load-more');
      if (lb) lb.style.display = (_activityPage < (pagination.pages || 1)) ? '' : 'none';
    } catch (err) {
      const t2 = document.querySelector('.activity-timeline');
      if (t2 && !append) {
        t2.innerHTML = '<div class="activity-loading"><i class="fas fa-exclamation-circle"></i><span>Failed to load activity: ' +
          esc(err.message || 'Request failed.') + '</span></div>';
      }
    }
  }

  function matchesCurrentActivityFilter(item) {
    const type = String(item.activity_type || '').toLowerCase();
    return _activityType === 'all' || type === _activityType;
  }

  function matchesActivityDateRange(item) {
    const date = String(item.created_at || '').slice(0, 10);
    return (!_activityDateFrom || date >= _activityDateFrom)
      && (!_activityDateTo || date <= _activityDateTo);
  }

  function normalizeUserActivity(item) {
    return ActivityDisplay.normalizeUserActivity(item);
  }

  function setupActivityFilters() {
    const filterSel = document.querySelector('.filter-select');
    if (filterSel) filterSel.addEventListener('change', () => { _activityType = filterSel.value; loadActivityLog(false); });

    const dateInputs = document.querySelectorAll('.activity-date-range input[type=date]');
    if (dateInputs[0]) dateInputs[0].addEventListener('change', () => { _activityDateFrom = dateInputs[0].value; loadActivityLog(false); });
    if (dateInputs[1]) dateInputs[1].addEventListener('change', () => { _activityDateTo   = dateInputs[1].value; loadActivityLog(false); });

    const lb = document.querySelector('.btn-load-more');
    if (lb) lb.addEventListener('click', () => { _activityPage++; loadActivityLog(true); });
  }

  // ── Preferences ───────────────────────────────────────────────────────────────
  async function loadPreferences() {
    try {
      const prefs = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
      if (prefs.language)    { const el = document.getElementById('language-pref'); if (el) el.value = prefs.language; }
      if (prefs.timezone)    { const el = document.getElementById('timezone-pref'); if (el) el.value = prefs.timezone; }
      if (prefs.date_format) { const el = document.getElementById('date-format');   if (el) el.value = prefs.date_format; }
      if (prefs.per_page)    { const el = document.getElementById('items-per-page'); if (el) el.value = prefs.per_page; }
      if (typeof NotificationAPI !== 'undefined') {
        const response = await NotificationAPI.getPreferences();
        const server = response?.data || response || {};
        document.querySelectorAll('[data-preference]').forEach(input => {
          const key = input.dataset.preference;
          input.checked = server[key] == 1 || server[key] === true;
        });
      }
    } catch (_) {}
  }

  async function savePreferences() {
    try {
      const langEl = document.getElementById('language-pref');
      const tzEl   = document.getElementById('timezone-pref');
      const dfEl   = document.getElementById('date-format');
      const ppEl   = document.getElementById('items-per-page');
      const prefs = {};
      if (langEl) prefs.language = langEl.value;
      if (tzEl) prefs.timezone = tzEl.value;
      if (dfEl) prefs.date_format = dfEl.value;
      if (ppEl) prefs.per_page = ppEl.value;
      localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
      const desktop = document.querySelector('[data-preference="desktop_enabled"]');
      if (desktop?.checked) {
        let permission = 'Notification' in window ? Notification.permission : 'unsupported';
        if (permission === 'default') {
          try { permission = await Notification.requestPermission(); } catch (_) { permission = 'denied'; }
        }
        if (permission !== 'granted') {
          desktop.checked = false;
          showToast('Desktop notifications require browser permission.', 'warning');
        }
      }
      if (typeof NotificationAPI !== 'undefined') {
        const payload = {};
        document.querySelectorAll('[data-preference]').forEach(input => {
          payload[input.dataset.preference] = input.checked;
        });
        await NotificationAPI.updatePreferences(payload);
      }
      showToast('Preferences saved.');
    } catch (_) {
      showToast('Failed to save preferences.', 'error');
    }
  }

  // ── Cancel / Reload ───────────────────────────────────────────────────────────
  function setupCancelBtns() {
    document.querySelectorAll('.btn-cancel').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (await showConfirm('Discard unsaved changes?', 'Discard Changes')) {
          if (_user) { populateForm(_user); populateSidebar(_user); }
          showToast('Changes discarded.', 'info');
        }
      });
    });
  }

  // ── Save button routing ───────────────────────────────────────────────────────
  function setupSaveBtns() {
    const personalSave = document.querySelector('#personal-tab .btn-save-profile');
    if (personalSave) personalSave.addEventListener('click', savePersonalInfo);

    const prefSave = document.querySelector('#preferences-tab .btn-save-profile');
    if (prefSave) prefSave.addEventListener('click', savePreferences);

    const pwBtn = document.querySelector('.btn-update-password');
    if (pwBtn) pwBtn.addEventListener('click', changePassword);
  }

  // ── Session management (API-backed) ───────────────────────────────────────────
  function setupSessionBtns() {
    if (window.LMSActiveSessions) {
      window.LMSActiveSessions.init();
    }
  }

  // ── Main init ─────────────────────────────────────────────────────────────────
  function initializeProfile() {
    _coursesLoaded = false;
    setupTabs();
    setupPasswordToggles();
    setupPhotoUpload();
    setupSaveBtns();
    setupCancelBtns();
    setupSessionBtns();
    setupActivityFilters();
    loadProfile();
  }

  // Listen for SPA navigation event from student/dashboard.html
  document.addEventListener('page:loaded', e => {
    if (e.detail?.page === 'myprofile') initializeProfile();
  });

})();
