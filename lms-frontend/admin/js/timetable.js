/* ============================================
   Admin Timetable Page
   SPA fragment: admin/page/timetable.html
============================================ */
(function () {
  'use strict';

  const LS_PERIODS = 'lms_tt_periods_v1';

  const S = {
    inited: false,
    view: 'class',
    page: 1,
    pageSize: 20,
    periods: [],
    schedules: [],
    filtered: [],
    classSubjects: [],
    classesById: new Map(),
    teachersById: new Map(),
    coursesById: new Map(),
    activeYearId: null,
    activeSemesterId: null,
    isPublished: false,
    importRows: [],
  };

  function titleCaseDay(v) {
    const raw = String(v || '').trim().toLowerCase();
    if (!raw) return '';
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  }

  function esc(v) {
    const s = String(v ?? '');
    return s.replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function toast(msg, type) {
    if (typeof showToast === 'function') showToast(msg, type || 'info');
  }

  function getUserInstitutionId() {
    const user = typeof Auth !== 'undefined' && typeof Auth.getUser === 'function' ? Auth.getUser() : null;
    return user && user.institution_id ? user.institution_id : null;
  }

  function getUserInstitutionKey() {
    const user = typeof Auth !== 'undefined' && typeof Auth.getUser === 'function' ? Auth.getUser() : null;
    if (!user) return '';
    return String(user.institution_uuid || user.institution_id || '').trim();
  }

  function setText(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  }

  function readJsonLS(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed == null ? fallback : parsed;
    } catch (_) {
      return fallback;
    }
  }

  function writeJsonLS(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {
      // ignore quota/storage errors
    }
  }

  async function init() {
    const root = document.getElementById('adminTimetableRoot');
    if (!root) return;
    S.page = 1;
    S.pageSize = getAdminItemsPerPage();
    // In SPA navigation, this page can be destroyed and recreated.
    // Bind events per rendered root instance instead of once globally.
    if (root.getAttribute('data-tt-bound') !== '1') {
      bindEvents();
      root.setAttribute('data-tt-bound', '1');
    }

    S.periods = [];

    await loadReferenceData();
    await loadSchedules();
    await loadPublishState();
    await loadPeriodSlots();
    renderPeriodList();
    renderAll();
  }

  function bindEvents() {
    on('ttRefreshBtn', 'click', async function () {
      await loadReferenceData();
      await loadSchedules();
      await loadPeriodSlots();
       await loadPublishState();
      renderAll();
      toast('Timetable refreshed', 'success');
    });

    on('ttViewClassBtn', 'click', function () {
      S.view = 'class';
      S.page = 1;
      syncViewTabs();
      renderTable();
    });

    on('ttViewTeacherBtn', 'click', function () {
      S.view = 'teacher';
      S.page = 1;
      syncViewTabs();
      renderTable();
    });

    ['ttClassFilter', 'ttTeacherFilter', 'ttDayFilter', 'ttAcademicYear', 'ttSemester'].forEach(function (id) {
      on(id, 'change', function () {
        if (id === 'ttAcademicYear') S.activeYearId = document.getElementById('ttAcademicYear').value || null;
        if (id === 'ttSemester') S.activeSemesterId = document.getElementById('ttSemester').value || null;
        S.page = 1;
        applyFilters();
        renderAll();
      });
    });

    on('ttAddPeriodBtn', 'click', addPeriod);
    on('ttAssignBtn', 'click', createSchedule);

    on('ttPublishBtn', 'click', async function () {
      try {
        await setPublishState(true);
        renderPublishState();
        toast('Timetable published', 'success');
      } catch (e) {
        toast((e && e.message) || 'Failed to publish timetable', 'error');
      }
    });

    on('ttUnpublishBtn', 'click', async function () {
      try {
        await setPublishState(false);
        renderPublishState();
        toast('Timetable unpublished', 'warning');
      } catch (e) {
        toast((e && e.message) || 'Failed to unpublish timetable', 'error');
      }
    });

    on('ttImportBtn', 'click', openImportModal);

    on('ttExportPdfBtn', 'click', handleExportPdfClick);
  }

  async function handleExportPdfClick() {
    const mode = await openExportModeModal();
    if (!mode) return;
    exportPdf(mode);
  }

  function openExportModeModal() {
    return new Promise(function (resolve) {
      const overlay = document.createElement('div');
      overlay.style.position = 'fixed';
      overlay.style.inset = '0';
      overlay.style.background = 'rgba(15, 23, 42, 0.55)';
      overlay.style.display = 'flex';
      overlay.style.alignItems = 'center';
      overlay.style.justifyContent = 'center';
      overlay.style.padding = '16px';
      overlay.style.zIndex = '3200';

      const modal = document.createElement('div');
      modal.style.width = '100%';
      modal.style.maxWidth = '520px';
      modal.style.background = '#ffffff';
      modal.style.borderRadius = '14px';
      modal.style.boxShadow = '0 20px 45px rgba(2, 6, 23, 0.25)';
      modal.style.overflow = 'hidden';

      modal.innerHTML = ''
        + '<div style="padding:14px 16px;border-bottom:1px solid #e2e8f0;background:#f8fafc">'
        + '<strong style="font-size:1rem;color:#0f172a"><i class="fas fa-calendar-alt" style="margin-right:6px;color:#2563eb"></i>Export / Print Timetable</strong>'
        + '</div>'
        + '<div style="padding:16px;display:grid;gap:10px">'
        + '<div style="font-size:.78rem;font-weight:700;color:#334155;text-transform:uppercase;letter-spacing:.04em">Grid timetable (classic print)</div>'
        + '<label style="display:flex;gap:8px;align-items:flex-start;padding:10px;border:1px solid #bfdbfe;background:#eff6ff;border-radius:10px;cursor:pointer">'
        + '<input type="radio" name="ttExportMode" value="grid_by_class" checked>'
        + '<span><strong>By Class — Grid</strong><br><small style="color:#64748b">Weekly grid, one page per class. Opens print view (Save as PDF).</small></span>'
        + '</label>'
        + '<label style="display:flex;gap:8px;align-items:flex-start;padding:10px;border:1px solid #e2e8f0;border-radius:10px;cursor:pointer">'
        + '<input type="radio" name="ttExportMode" value="grid_by_teacher">'
        + '<span><strong>By Teacher — Grid</strong><br><small style="color:#64748b">Weekly grid per teacher; shared classes combined.</small></span>'
        + '</label>'
        + '<label style="display:flex;gap:8px;align-items:flex-start;padding:10px;border:1px solid #e2e8f0;border-radius:10px;cursor:pointer">'
        + '<input type="radio" name="ttExportMode" value="grid_by_room">'
        + '<span><strong>By Room — Grid</strong><br><small style="color:#64748b">Weekly grid per room/venue.</small></span>'
        + '</label>'
        + '<hr style="border:none;border-top:1px solid #e5e7eb;margin:4px 0">'
        + '<div style="font-size:.78rem;font-weight:700;color:#334155;text-transform:uppercase;letter-spacing:.04em">List (legacy PDF)</div>'
        + '<label style="display:flex;gap:8px;align-items:flex-start;padding:10px;border:1px solid #e2e8f0;border-radius:10px;cursor:pointer">'
        + '<input type="radio" name="ttExportMode" value="combined">'
        + '<span><strong>Combined List</strong><br><small style="color:#64748b">One continuous list table.</small></span>'
        + '</label>'
        + '<label style="display:flex;gap:8px;align-items:flex-start;padding:10px;border:1px solid #e2e8f0;border-radius:10px;cursor:pointer">'
        + '<input type="radio" name="ttExportMode" value="by_class">'
        + '<span><strong>By Class — List</strong></span>'
        + '</label>'
        + '<label style="display:flex;gap:8px;align-items:flex-start;padding:10px;border:1px solid #e2e8f0;border-radius:10px;cursor:pointer">'
        + '<input type="radio" name="ttExportMode" value="by_teacher">'
        + '<span><strong>By Teacher — List</strong></span>'
        + '</label>'
        + '</div>'
        + '<div style="padding:12px 16px;border-top:1px solid #e2e8f0;display:flex;justify-content:flex-end;gap:8px">'
        + '<button type="button" id="ttExportModeCancel" class="btn btn-sm btn-outline">Cancel</button>'
        + '<button type="button" id="ttExportModeConfirm" class="btn btn-sm btn-primary">Export</button>'
        + '</div>';

      overlay.appendChild(modal);
      document.body.appendChild(overlay);

      const cancelBtn = modal.querySelector('#ttExportModeCancel');
      const confirmBtn = modal.querySelector('#ttExportModeConfirm');

      function cleanup(result) {
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        document.removeEventListener('keydown', onKeydown);
        resolve(result);
      }

      function onKeydown(e) {
        if (e.key === 'Escape') cleanup(null);
      }

      if (cancelBtn) cancelBtn.addEventListener('click', function () { cleanup(null); });
      if (confirmBtn) {
        confirmBtn.addEventListener('click', function () {
          const selected = modal.querySelector('input[name="ttExportMode"]:checked');
          cleanup(selected ? selected.value : 'combined');
        });
      }

      overlay.addEventListener('click', function (e) {
        if (e.target === overlay) cleanup(null);
      });

      document.addEventListener('keydown', onKeydown);
      if (confirmBtn) confirmBtn.focus();
    });
  }

  function on(id, evt, handler) {
    const el = document.getElementById(id);
    if (el) el.addEventListener(evt, handler);
  }

  async function loadReferenceData() {
    const institutionId = getUserInstitutionId();
    const csParams = { limit: 1000 };
    const clParams = { page: 1, limit: 1000 };
    if (institutionId) {
      csParams.institution_id = institutionId;
      clParams.institution_id = institutionId;
    }

    const [classSubjectsRes, classesRes, yearCurrentRes, semCurrentRes] = await Promise.all([
      API.get(API_ENDPOINTS.CLASS_SUBJECTS, csParams),
      API.get(API_ENDPOINTS.CLASSES, clParams),
      API.get(API_ENDPOINTS.ACADEMIC_YEAR_CURRENT),
      API.get(API_ENDPOINTS.SEMESTER_CURRENT),
    ]);

    const classSubjects = toArray(classSubjectsRes);
    const classesPayload = classesRes && classesRes.data ? classesRes.data : classesRes;
    const classes = Array.isArray(classesPayload && classesPayload.classes) ? classesPayload.classes : toArray(classesRes);
    const yearCurrent = (yearCurrentRes && (yearCurrentRes.data || yearCurrentRes)) || null;
    const semCurrent = (semCurrentRes && (semCurrentRes.data || semCurrentRes)) || null;

    const years = yearCurrent
      ? [{
          academic_year_id: yearCurrent.academic_year_id || yearCurrent.id || '',
          year_name: yearCurrent.year_name || yearCurrent.name || 'Current Academic Year',
        }]
      : [];

    const semesters = semCurrent
      ? [{
          semester_id: semCurrent.semester_id || semCurrent.id || '',
          semester_name: semCurrent.semester_name || semCurrent.name || 'Current Semester',
        }]
      : [];

    S.classSubjects = classSubjects;
    S.classesById = new Map();
    S.teachersById = new Map();
    S.coursesById = new Map();

    classes.forEach(function (c) {
      if (c && c.class_id != null) S.classesById.set(String(c.class_id), c);
    });

    classSubjects.forEach(function (cs) {
      if (cs.teacher_id != null) {
        S.teachersById.set(String(cs.teacher_id), {
          teacher_id: cs.teacher_id,
          teacher_name: cs.teacher_name || 'Unassigned teacher',
        });
      }
      if (cs.course_id != null) {
        S.coursesById.set(String(cs.course_id), cs);
      }
    });

    renderYearSemesterFilters(years, semesters);
    renderCourseSelect();
    renderClassTeacherFilters();
  }

  async function loadSchedules() {
    const all = [];
    for (let i = 0; i < S.classSubjects.length; i++) {
      const cs = S.classSubjects[i];
      if (!cs || !cs.course_id) continue;
      try {
        const res = await ClassScheduleAPI.getByCourse(cs.course_id);
        const rows = toArray(res).map(function (r) {
          const merged = Object.assign({}, r, {
            course_id: r.course_id || cs.course_id,
            day_of_week: titleCaseDay(r.day_of_week),
            period_label: r.period_label || '',
            class_id: cs.class_id,
            class_name: cs.class_name || getClassName(cs.class_id),
            teacher_id: cs.teacher_id,
            teacher_name: cs.teacher_name || getTeacherName(cs.teacher_id),
            subject_name: cs.subject_name || cs.course_name || 'Subject',
            room_name: r.room_name || r.room || '',
          });
          return merged;
        });
        all.push.apply(all, rows);
      } catch (_) {
        // ignore schedule fetch failures per class-subject
      }
    }
    S.schedules = all;
    applyFilters();
  }

  function applyFilters() {
    const classId = value('ttClassFilter');
    const teacherId = value('ttTeacherFilter');
    const day = value('ttDayFilter');

    S.filtered = S.schedules.filter(function (r) {
      if (classId && String(r.class_id) !== classId) return false;
      if (teacherId && String(r.teacher_id) !== teacherId) return false;
      if (day && String(r.day_of_week || '') !== day) return false;
      return true;
    });
  }

  function value(id) {
    const el = document.getElementById(id);
    return el ? (el.value || '') : '';
  }

  function renderAll() {
    renderStats();
    renderTable();
    renderConflicts();
    renderPublishState();
  }

  function renderStats() {
    const total = S.filtered.length;
    const activeClasses = new Set(S.filtered.map(function (r) { return String(r.class_id || ''); }).filter(Boolean)).size;
    const conflicts = detectConflicts(S.filtered).length;

    setText('ttTotalSchedules', String(total));
    setText('ttActiveClasses', String(activeClasses));
    setText('ttConflictCount', String(conflicts));
  }

  function renderTable() {
    const thead = document.getElementById('ttTableHead');
    const tbody = document.getElementById('ttTableBody');
    if (!thead || !tbody) return;

    const totalPages = Math.max(1, Math.ceil(S.filtered.length / S.pageSize));
    if (S.page > totalPages) S.page = totalPages;
    if (S.page < 1) S.page = 1;

    const startIdx = (S.page - 1) * S.pageSize;
    const endIdx = startIdx + S.pageSize;
    const pageRows = S.filtered
      .slice()
      .sort(sortByDayThenTime)
      .slice(startIdx, endIdx);

    if (!pageRows.length) {
      thead.innerHTML = '';
      tbody.innerHTML = '<tr><td class="tt-empty" colspan="8"><i class="fas fa-inbox"></i>No timetable records yet.</td></tr>';
      renderTablePagination(0, 0, 0);
      return;
    }

    if (S.view === 'class') {
      thead.innerHTML = '<tr>'
        + '<th>Class</th><th>Day</th><th>Time</th><th>Period</th><th>Subject</th><th>Teacher</th><th>Room</th><th>Status</th><th>Actions</th>'
        + '</tr>';
      tbody.innerHTML = pageRows
        .map(function (r) {
          const status = isPublished() ? '<span class="tt-chip published">Published</span>' : '<span class="tt-chip unpublished">Draft</span>';
          const scheduleId = r.schedule_id || r.id || '';
          return '<tr>'
            + '<td>' + esc(r.class_name || getClassName(r.class_id)) + '</td>'
            + '<td>' + esc(r.day_of_week && typeof r.day_of_week.toUpperCase === 'function' ? r.day_of_week.toUpperCase() : '-') + '</td>'
            + '<td>' + esc(formatTimeRange(r.start_time, r.end_time)) + '</td>'
            + '<td>' + esc(r.period_label || '-') + '</td>'
            + '<td>' + esc(r.subject_name || '-') + '</td>'
            + '<td>' + esc(r.teacher_name || '-') + '</td>'
            + '<td>' + esc(r.room_name || '-') + '</td>'
            + '<td>' + status + '</td>'
            + '<td>'
            + '<button class="btn btn-sm btn-outline tt-edit" data-course-id="' + esc(String(r.course_id || '')) + '" data-schedule-id="' + esc(String(scheduleId)) + '"><i class="fas fa-pen"></i></button> '
            + '<button class="btn btn-sm btn-outline tt-del" data-course-id="' + esc(String(r.course_id || '')) + '" data-schedule-id="' + esc(String(scheduleId)) + '"><i class="fas fa-trash"></i></button>'
            + '</td>'
            + '</tr>';
        }).join('');
    } else {
      thead.innerHTML = '<tr>'
        + '<th>Teacher</th><th>Day</th><th>Time</th><th>Period</th><th>Class</th><th>Subject</th><th>Room</th><th>Status</th><th>Actions</th>'
        + '</tr>';
      tbody.innerHTML = pageRows
        .map(function (r) {
          const status = isPublished() ? '<span class="tt-chip published">Published</span>' : '<span class="tt-chip unpublished">Draft</span>';
          const scheduleId = r.schedule_id || r.id || '';
          return '<tr>'
            + '<td>' + esc(r.teacher_name && typeof r.teacher_name.toUpperCase === 'function' ? r.teacher_name.toUpperCase() : '-') + '</td>'
            + '<td>' + esc(r.day_of_week && typeof r.day_of_week.toUpperCase === 'function' ? r.day_of_week.toUpperCase() : '-') + '</td>'
            + '<td>' + esc(formatTimeRange(r.start_time, r.end_time)) + '</td>'
            + '<td>' + esc(r.period_label || '-') + '</td>'
            + '<td>' + esc(r.class_name && typeof r.class_name.toTitleCase === 'function' ? r.class_name.toTitleCase() : getClassName(r.class_id)) + '</td>'
            + '<td>' + esc(r.subject_name && typeof r.subject_name.toUpperCase === 'function' ? r.subject_name.toUpperCase() : '-') + '</td>'
            + '<td>' + esc(r.room_name && typeof r.room_name.toUpperCase === 'function' ? r.room_name.toUpperCase() : '-') + '</td>'
            + '<td>' + status + '</td>'
            + '<td>'
            + '<button class="btn btn-sm btn-outline tt-edit" data-course-id="' + esc(String(r.course_id || '')) + '" data-schedule-id="' + esc(String(scheduleId)) + '"><i class="fas fa-pen"></i></button> '
            + '<button class="btn btn-sm btn-outline tt-del" data-course-id="' + esc(String(r.course_id || '')) + '" data-schedule-id="' + esc(String(scheduleId)) + '"><i class="fas fa-trash"></i></button>'
            + '</td>'
            + '</tr>';
        }).join('');
    }

    bindEditButtons();
    bindDeleteButtons();
    renderTablePagination(startIdx + 1, Math.min(endIdx, S.filtered.length), S.filtered.length);
  }

  function renderTablePagination(from, to, total) {
    const tableWrap = document.querySelector('.tt-card .tt-card-body .tt-table-wrap');
    if (!tableWrap || !tableWrap.parentNode) return;

    let bar = document.getElementById('ttTablePager');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'ttTablePager';
      bar.style.display = 'flex';
      bar.style.justifyContent = 'space-between';
      bar.style.alignItems = 'center';
      bar.style.gap = '8px';
      bar.style.flexWrap = 'wrap';
      bar.style.marginTop = '10px';
      tableWrap.parentNode.appendChild(bar);
    }

    if (!total) {
      bar.innerHTML = '<span style="font-size:.8rem;color:#64748b">No records</span>';
      return;
    }

    const totalPages = Math.max(1, Math.ceil(total / S.pageSize));
    let buttons = '';
    buttons += '<button type="button" class="btn btn-sm btn-outline" data-page="' + (S.page - 1) + '" ' + (S.page === 1 ? 'disabled' : '') + '><i class="fas fa-chevron-left"></i></button>';

    for (let p = 1; p <= totalPages; p++) {
      if (p === 1 || p === totalPages || (p >= S.page - 2 && p <= S.page + 2)) {
        const isActive = p === S.page;
        buttons += '<button type="button" class="btn btn-sm ' + (isActive ? 'btn-primary' : 'btn-outline') + '" data-page="' + p + '">' + p + '</button>';
      } else if (p === S.page - 3 || p === S.page + 3) {
        buttons += '<button type="button" class="btn btn-sm btn-outline" disabled>...</button>';
      }
    }

    buttons += '<button type="button" class="btn btn-sm btn-outline" data-page="' + (S.page + 1) + '" ' + (S.page === totalPages ? 'disabled' : '') + '><i class="fas fa-chevron-right"></i></button>';

    bar.innerHTML = ''
      + '<span style="font-size:.8rem;color:#64748b">Showing ' + from + '-' + to + ' of ' + total + ' records</span>'
      + '<div id="ttPageButtons" style="display:flex;gap:6px;flex-wrap:wrap">' + buttons + '</div>';

    const pageButtons = bar.querySelectorAll('#ttPageButtons button[data-page]');
    pageButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        const target = Number(btn.getAttribute('data-page'));
        if (!target || target < 1 || target > totalPages || target === S.page) return;
        S.page = target;
        renderTable();
      });
    });
  }

  function bindEditButtons() {
    const buttons = document.querySelectorAll('.tt-edit');
    buttons.forEach(function (btn) {
      btn.addEventListener('click', async function () {
        const courseId = btn.getAttribute('data-course-id');
        const scheduleId = btn.getAttribute('data-schedule-id');
        if (!courseId || !scheduleId) return;

        const current = S.schedules.find(function (r) {
          return String(r.schedule_id || r.id) === String(scheduleId);
        });
        if (!current) {
          toast('Schedule record not found in view.', 'warning');
          return;
        }

        const editData = await openScheduleEditModal(current);
        if (!editData) return;

        try {
          const payload = {
            day_of_week: editData.day,
            start_time: editData.start,
            end_time: editData.end,
            period_label: editData.periodLabel || null,
            room: editData.room || null,
            status: editData.status,
          };

          await ClassScheduleAPI.updateForCourse(courseId, scheduleId, payload);

          current.day_of_week = editData.day;
          current.start_time = editData.start;
          current.end_time = editData.end;
          current.period_label = editData.periodLabel;
          current.room = editData.room;
          current.room_name = editData.room;
          current.status = editData.status;

          applyFilters();
          renderAll();
          toast('Schedule updated', 'success');
        } catch (e) {
          toast((e && e.message) || 'Failed to update schedule', 'error');
        }
      });
    });
  }

  function openScheduleEditModal(current) {
    return new Promise(function (resolve) {
      const overlay = document.createElement('div');
      overlay.style.position = 'fixed';
      overlay.style.inset = '0';
      overlay.style.background = 'rgba(15, 23, 42, 0.55)';
      overlay.style.display = 'flex';
      overlay.style.alignItems = 'center';
      overlay.style.justifyContent = 'center';
      overlay.style.padding = '16px';
      overlay.style.zIndex = '3000';

      const modal = document.createElement('div');
      modal.style.width = '100%';
      modal.style.maxWidth = '540px';
      modal.style.background = '#ffffff';
      modal.style.borderRadius = '14px';
      modal.style.boxShadow = '0 20px 45px rgba(2, 6, 23, 0.25)';
      modal.style.overflow = 'hidden';

      const currentDay = titleCaseDay(current.day_of_week) || 'Monday';
      const currentStart = String(current.start_time || '');
      const currentEnd = String(current.end_time || '');
      const currentPeriod = String(current.period_label || '');
      const currentRoom = String(current.room_name || current.room || '');
      const currentStatus = String(current.status || 'active').toLowerCase() === 'inactive' ? 'inactive' : 'active';

      modal.innerHTML = ''
        + '<div style="padding:14px 16px;border-bottom:1px solid #e2e8f0;background:#f8fafc">'
        + '<strong style="font-size:1rem;color:#0f172a">Edit Schedule</strong>'
        + '</div>'
        + '<div style="padding:16px;display:grid;gap:12px">'
        + '<label style="display:grid;gap:6px;font-size:.86rem;color:#334155">'
        + '<span>Day</span>'
        + '<select id="ttEditDay" style="padding:10px;border:1px solid #cbd5e1;border-radius:10px">'
        + ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map(function (d) {
          const selected = d === currentDay ? ' selected' : '';
          return '<option value="' + esc(d) + '"' + selected + '>' + esc(d) + '</option>';
        }).join('')
        + '</select>'
        + '</label>'
        + '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">'
        + '<label style="display:grid;gap:6px;font-size:.86rem;color:#334155">'
        + '<span>Start Time</span>'
        + '<input id="ttEditStart" type="time" step="1" value="' + esc(currentStart) + '" style="padding:10px;border:1px solid #cbd5e1;border-radius:10px">'
        + '</label>'
        + '<label style="display:grid;gap:6px;font-size:.86rem;color:#334155">'
        + '<span>End Time</span>'
        + '<input id="ttEditEnd" type="time" step="1" value="' + esc(currentEnd) + '" style="padding:10px;border:1px solid #cbd5e1;border-radius:10px">'
        + '</label>'
        + '</div>'
        + '<label style="display:grid;gap:6px;font-size:.86rem;color:#334155">'
        + '<span>Period Label (optional)</span>'
        + '<input id="ttEditPeriod" type="text" value="' + esc(currentPeriod) + '" placeholder="e.g. Period 2" style="padding:10px;border:1px solid #cbd5e1;border-radius:10px">'
        + '</label>'
        + '<label style="display:grid;gap:6px;font-size:.86rem;color:#334155">'
        + '<span>Room (optional)</span>'
        + '<input id="ttEditRoom" type="text" value="' + esc(currentRoom) + '" placeholder="e.g. Room A101" style="padding:10px;border:1px solid #cbd5e1;border-radius:10px">'
        + '</label>'
        + '<label style="display:grid;gap:6px;font-size:.86rem;color:#334155">'
        + '<span>Status</span>'
        + '<select id="ttEditStatus" style="padding:10px;border:1px solid #cbd5e1;border-radius:10px">'
        + '<option value="active"' + (currentStatus === 'active' ? ' selected' : '') + '>Active</option>'
        + '<option value="inactive"' + (currentStatus === 'inactive' ? ' selected' : '') + '>Inactive</option>'
        + '</select>'
        + '</label>'
        + '<div id="ttEditErr" style="display:none;color:#b91c1c;font-size:.82rem"></div>'
        + '</div>'
        + '<div style="padding:12px 16px;border-top:1px solid #e2e8f0;display:flex;justify-content:flex-end;gap:8px">'
        + '<button type="button" id="ttEditCancel" class="btn btn-sm btn-outline">Cancel</button>'
        + '<button type="button" id="ttEditSave" class="btn btn-sm btn-primary">Save Changes</button>'
        + '</div>';

      overlay.appendChild(modal);
      document.body.appendChild(overlay);

      const dayEl = modal.querySelector('#ttEditDay');
      const startEl = modal.querySelector('#ttEditStart');
      const endEl = modal.querySelector('#ttEditEnd');
      const periodEl = modal.querySelector('#ttEditPeriod');
      const roomEl = modal.querySelector('#ttEditRoom');
      const statusEl = modal.querySelector('#ttEditStatus');
      const errorEl = modal.querySelector('#ttEditErr');
      const cancelEl = modal.querySelector('#ttEditCancel');
      const saveEl = modal.querySelector('#ttEditSave');

      function cleanup(result) {
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        document.removeEventListener('keydown', onKeydown);
        resolve(result);
      }

      function showError(msg) {
        if (!errorEl) return;
        errorEl.textContent = msg;
        errorEl.style.display = 'block';
      }

      function onKeydown(e) {
        if (e.key === 'Escape') cleanup(null);
      }

      function onSave() {
        const day = titleCaseDay(dayEl && dayEl.value);
        const start = normalizeTime(startEl && startEl.value || '');
        const end = normalizeTime(endEl && endEl.value || '');
        const periodLabel = String(periodEl && periodEl.value || '').trim();
        const room = String(roomEl && roomEl.value || '').trim();
        const status = String(statusEl && statusEl.value || '').trim().toLowerCase();

        if (!day) {
          showError('Day is required.');
          return;
        }
        if (!start || !end) {
          showError('Start and end times are required.');
          return;
        }
        if (!isEndAfterStart(start, end)) {
          showError('End time must be after start time.');
          return;
        }
        if (status !== 'active' && status !== 'inactive') {
          showError('Status must be active or inactive.');
          return;
        }

        cleanup({
          day: day,
          start: start,
          end: end,
          periodLabel: periodLabel,
          room: room,
          status: status,
        });
      }

      if (cancelEl) cancelEl.addEventListener('click', function () { cleanup(null); });
      if (saveEl) saveEl.addEventListener('click', onSave);
      overlay.addEventListener('click', function (e) {
        if (e.target === overlay) cleanup(null);
      });
      document.addEventListener('keydown', onKeydown);

      if (startEl) startEl.focus();
    });
  }

  function bindDeleteButtons() {
    const buttons = document.querySelectorAll('.tt-del');
    buttons.forEach(function (btn) {
      btn.addEventListener('click', async function () {
        const courseId = btn.getAttribute('data-course-id');
        const scheduleId = btn.getAttribute('data-schedule-id');
        if (!courseId || !scheduleId) return;
        const approved = await openDeleteConfirmModal();
        if (!approved) return;
        try {
          await ClassScheduleAPI.deleteForCourse(courseId, scheduleId);
          S.schedules = S.schedules.filter(function (r) {
            return String(r.schedule_id || r.id) !== String(scheduleId);
          });
          applyFilters();
          renderAll();
          toast('Schedule deleted', 'success');
        } catch (e) {
          toast((e && e.message) || 'Failed to delete schedule', 'error');
        }
      });
    });
  }

  function openDeleteConfirmModal() {
    return new Promise(function (resolve) {
      const overlay = document.createElement('div');
      overlay.style.position = 'fixed';
      overlay.style.inset = '0';
      overlay.style.background = 'rgba(15, 23, 42, 0.55)';
      overlay.style.display = 'flex';
      overlay.style.alignItems = 'center';
      overlay.style.justifyContent = 'center';
      overlay.style.padding = '16px';
      overlay.style.zIndex = '3000';

      const modal = document.createElement('div');
      modal.style.width = '100%';
      modal.style.maxWidth = '460px';
      modal.style.background = '#ffffff';
      modal.style.borderRadius = '14px';
      modal.style.boxShadow = '0 20px 45px rgba(2, 6, 23, 0.25)';
      modal.style.overflow = 'hidden';

      modal.innerHTML = ''
        + '<div style="padding:14px 16px;border-bottom:1px solid #e2e8f0;background:#fef2f2">'
        + '<strong style="font-size:1rem;color:#7f1d1d">Delete Schedule</strong>'
        + '</div>'
        + '<div style="padding:16px;color:#334155;font-size:.92rem">'
        + 'Are you sure you want to delete this timetable entry? This action cannot be undone.'
        + '</div>'
        + '<div style="padding:12px 16px;border-top:1px solid #e2e8f0;display:flex;justify-content:flex-end;gap:8px">'
        + '<button type="button" id="ttDelCancel" class="btn btn-sm btn-outline">Cancel</button>'
        + '<button type="button" id="ttDelConfirm" class="btn btn-sm btn-danger">Delete</button>'
        + '</div>';

      overlay.appendChild(modal);
      document.body.appendChild(overlay);

      const cancelEl = modal.querySelector('#ttDelCancel');
      const confirmEl = modal.querySelector('#ttDelConfirm');

      function cleanup(result) {
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        document.removeEventListener('keydown', onKeydown);
        resolve(result);
      }

      function onKeydown(e) {
        if (e.key === 'Escape') cleanup(false);
      }

      if (cancelEl) cancelEl.addEventListener('click', function () { cleanup(false); });
      if (confirmEl) confirmEl.addEventListener('click', function () { cleanup(true); });

      overlay.addEventListener('click', function (e) {
        if (e.target === overlay) cleanup(false);
      });
      document.addEventListener('keydown', onKeydown);

      if (confirmEl) confirmEl.focus();
    });
  }

  function renderConflicts() {
    const tbody = document.getElementById('ttConflictBody');
    if (!tbody) return;
    const conflicts = detectConflicts(S.filtered);
    if (!conflicts.length) {
      tbody.innerHTML = '<tr><td class="tt-empty" colspan="4"><i class="fas fa-check-circle"></i>No conflicts detected.</td></tr>';
      return;
    }

    tbody.innerHTML = conflicts.map(function (c) {
      return '<tr>'
        + '<td>' + esc(c.teacher_name && typeof c.teacher_name.toUpperCase === 'function' ? c.teacher_name.toUpperCase() : '-') + '</td>'
        + '<td>' + esc(c.day && typeof c.day.toUpperCase === 'function' ? c.day.toUpperCase() : '-') + '</td>'
        + '<td><span class="tt-chip conflict">Overlapping</span> ' + esc(c.time) + '</td>'
        + '<td>' + esc(c.classes.join(' | ')) + '</td>'
        + '</tr>';
    }).join('');
  }

  function detectConflicts(rows) {
    const byTeacherDay = new Map();
    rows.forEach(function (r) {
      const teacherId = String(r.teacher_id || '');
      const day = String(r.day_of_week || '');
      if (!teacherId || !day) return;
      const key = teacherId + '|' + day;
      if (!byTeacherDay.has(key)) byTeacherDay.set(key, []);
      byTeacherDay.get(key).push(r);
    });

    const conflicts = [];
    byTeacherDay.forEach(function (list) {
      list.sort(function (a, b) {
        return String(a.start_time || '').localeCompare(String(b.start_time || ''));
      });
      for (let i = 0; i < list.length - 1; i++) {
        const current = list[i];
        const next = list[i + 1];
        if (overlap(current.start_time, current.end_time, next.start_time, next.end_time)) {
          conflicts.push({
            teacher_name: current.teacher_name || next.teacher_name || '-',
            day: current.day_of_week || next.day_of_week || '-',
            time: formatTimeRange(current.start_time, current.end_time) + ' vs ' + formatTimeRange(next.start_time, next.end_time),
            classes: [
              current.class_name || getClassName(current.class_id),
              next.class_name || getClassName(next.class_id),
            ],
          });
        }
      }
    });
    return conflicts;
  }

  // fixerMarker: 2026-12-12 timetable-time-normalization
  function normalizeTime(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    // AM/PM
    const ampm = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*([AP]M)$/i);
    if (ampm) {
      let hh = parseInt(ampm[1], 10);
      const mm = parseInt(ampm[2], 10);
      const ss = ampm[3] != null ? parseInt(ampm[3], 10) : null;
      const ap = String(ampm[4]).toUpperCase();
      if (ap === 'PM' && hh < 12) hh += 12;
      if (ap === 'AM' && hh === 12) hh = 0;
      const HH = String(hh).padStart(2, '0');
      const MM = String(mm).padStart(2, '0');
      if (ss != null) return HH + ':' + MM + ':' + String(ss).padStart(2, '0');
      return HH + ':' + MM;
    }
    // 24h with optional seconds / fractional seconds
    const m = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/);
    if (!m) return raw;
    const hh = String(parseInt(m[1], 10)).padStart(2, '0');
    const mm = String(parseInt(m[2], 10)).padStart(2, '0');
    if (m[3] != null) {
      const ss = String(parseInt(m[3], 10)).padStart(2, '0');
      return hh + ':' + mm + ':' + ss;
    }
    return hh + ':' + mm;
  }

  function timeToMinutes(value) {
    const t = normalizeTime(value);
    const m = t.match(/^(\d{2}):(\d{2})(?::(\d{2}))?$/);
    if (!m) return NaN;
    return (parseInt(m[1], 10) * 60) + parseInt(m[2], 10);
  }

  function isEndAfterStart(start, end) {
    const s = timeToMinutes(start);
    const e = timeToMinutes(end);
    if (!Number.isFinite(s) || !Number.isFinite(e)) {
      return normalizeTime(start) < normalizeTime(end);
    }
    return s < e;
  }

  function overlap(aStart, aEnd, bStart, bEnd) {
    const aS = timeToMinutes(aStart);
    const aE = timeToMinutes(aEnd);
    const bS = timeToMinutes(bStart);
    const bE = timeToMinutes(bEnd);
    if ([aS, aE, bS, bE].every(Number.isFinite)) {
      return aS < bE && bS < aE;
    }
    const aSn = normalizeTime(aStart);
    const aEn = normalizeTime(aEnd);
    const bSn = normalizeTime(bStart);
    const bEn = normalizeTime(bEnd);
    if (!aSn || !aEn || !bSn || !bEn) return false;
    return aSn < bEn && bSn < aEn;
  }

  function sortByDayThenTime(a, b) {
    const dayOrder = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
    const da = dayOrder.indexOf(String(a.day_of_week || ''));
    const db = dayOrder.indexOf(String(b.day_of_week || ''));
    if (da !== db) return da - db;
    return normalizeTime(a.start_time || '').localeCompare(normalizeTime(b.start_time || ''));
  }

  function formatTimeRange(start, end) {
    if (!start && !end) return '-';
    return String(start || '-') + ' - ' + String(end || '-');
  }

  function getClassName(classId) {
    const c = S.classesById.get(String(classId));
    return c ? (c.class_name || c.name || ('Class ' + classId)) : ('Class ' + classId);
  }

  function getTeacherName(teacherId) {
    const t = S.teachersById.get(String(teacherId));
    return t ? (t.teacher_name || ('Teacher ' + teacherId)) : ('Teacher ' + teacherId);
  }

  function renderCourseSelect() {
    const sel = document.getElementById('ttCourseSelect');
    if (!sel) return;
    if (!S.classSubjects.length) {
      sel.innerHTML = '<option value="">No class-subject records found</option>';
      return;
    }
    sel.innerHTML = '<option value="">Select class + subject</option>'
      + S.classSubjects.map(function (cs) {
        const text = (cs.class_name || getClassName(cs.class_id))
          + ' - '
          + (cs.subject_name || cs.course_name || 'Subject')
          + ' ('
          + (cs.teacher_name || 'No teacher')
          + ')';
        return '<option value="' + esc(String(cs.course_id)) + '">' + esc(text) + '</option>';
      }).join('');
  }

  function renderClassTeacherFilters() {
    const classSel = document.getElementById('ttClassFilter');
    const teacherSel = document.getElementById('ttTeacherFilter');
    if (classSel) {
      const seenClasses = new Map();
      S.classSubjects.forEach(function (cs) {
        if (cs.class_id != null) seenClasses.set(String(cs.class_id), cs.class_name || getClassName(cs.class_id));
      });
      classSel.innerHTML = '<option value="">All Classes</option>'
        + Array.from(seenClasses.entries()).map(function (entry) {
          return '<option value="' + esc(entry[0]) + '">' + esc(entry[1]) + '</option>';
        }).join('');
    }

    if (teacherSel) {
      teacherSel.innerHTML = '<option value="">All Teachers</option>'
        + Array.from(S.teachersById.values()).map(function (t) {
          return '<option value="' + esc(String(t.teacher_id)) + '">' + esc(t.teacher_name || ('Teacher ' + t.teacher_id)) + '</option>';
        }).join('');
    }
  }

  function renderYearSemesterFilters(years, semesters) {
    const ySel = document.getElementById('ttAcademicYear');
    const sSel = document.getElementById('ttSemester');
    if (ySel) {
      ySel.innerHTML = (years.length ? years : [{ academic_year_id: '', year_name: 'All Academic Years' }]).map(function (y) {
        const id = y.academic_year_id != null ? y.academic_year_id : '';
        const name = y.year_name || y.name || 'Academic Year';
        return '<option value="' + esc(String(id)) + '">' + esc(name) + '</option>';
      }).join('');
      S.activeYearId = ySel.value || null;
    }

    if (sSel) {
      sSel.innerHTML = (semesters.length ? semesters : [{ semester_id: '', name: 'All Semesters' }]).map(function (s) {
        const id = s.semester_id != null ? s.semester_id : '';
        const name = s.semester_name || s.name || 'Semester';
        return '<option value="' + esc(String(id)) + '">' + esc(name) + '</option>';
      }).join('');
      S.activeSemesterId = sSel.value || null;
    }
  }

  function syncViewTabs() {
    const classBtn = document.getElementById('ttViewClassBtn');
    const teacherBtn = document.getElementById('ttViewTeacherBtn');
    if (classBtn) classBtn.classList.toggle('active', S.view === 'class');
    if (teacherBtn) teacherBtn.classList.toggle('active', S.view === 'teacher');
  }

  function addPeriod() {
    void addPeriodAsync();
  }

  async function addPeriodAsync() {
    const label = value('ttPeriodLabel').trim();
    const start = normalizeTime(value('ttPeriodStart'));
    const end = normalizeTime(value('ttPeriodEnd'));

    if (!label || !start || !end) {
      toast('Provide period label, start, and end time.', 'warning');
      return;
    }
    if (!isEndAfterStart(start, end)) {
      toast('Period end time must be after start time.', 'warning');
      return;
    }

    S.periods.push({
      id: Date.now(),
      label: label,
      start: start,
      end: end,
    });

    await persistPeriodSlots();
    renderPeriodList();

    const tag = document.getElementById('ttPeriodTag');
    if (tag && !tag.value) tag.value = label;
    const st = document.getElementById('ttStartTime');
    const en = document.getElementById('ttEndTime');
    if (st && !st.value) st.value = start;
    if (en && !en.value) en.value = end;
  }

  function renderPeriodList() {
    const wrap = document.getElementById('ttPeriodList');
    if (!wrap) return;
    if (!S.periods.length) {
      wrap.innerHTML = '<div class="tt-empty" style="grid-column:1/-1"><i class="fas fa-clock"></i>No period slots yet.</div>';
      return;
    }

    wrap.innerHTML = S.periods.map(function (p) {
      return '<div class="tt-period" data-period-id="' + esc(String(p.id)) + '" style="cursor:pointer;transition:all .2s ease;position:relative" onmouseover="this.style.boxShadow=\'0 4px 12px rgba(59, 130, 246, 0.2)\';" onmouseout="this.style.boxShadow=\'\';">'
        + '<div><strong>' + esc(p.label) + '</strong><br><span style="font-size:.74rem;color:#64748b">' + esc(p.start + ' - ' + p.end) + '</span></div>'
        + '<button class="btn btn-sm btn-outline tt-period-del" data-id="' + esc(String(p.id)) + '" style="position:absolute;top:8px;right:8px"><i class="fas fa-xmark"></i></button>'
        + '</div>';
    }).join('');

    const periods = wrap.querySelectorAll('.tt-period');
    periods.forEach(function (card) {
      card.addEventListener('click', function (e) {
        if (e.target.closest('.tt-period-del')) return;

        const periodId = card.getAttribute('data-period-id');
        const period = S.periods.find(function (p) { return String(p.id) === String(periodId); });
        if (!period) return;

        const periodTagEl = document.getElementById('ttPeriodTag');
        const startTimeEl = document.getElementById('ttStartTime');
        const endTimeEl = document.getElementById('ttEndTime');

        if (periodTagEl) periodTagEl.value = period.label;
        if (startTimeEl) startTimeEl.value = period.start;
        if (endTimeEl) endTimeEl.value = period.end;

        toast('Period "' + period.label + '" selected', 'info');
      });
    });

    const buttons = wrap.querySelectorAll('.tt-period-del');
    buttons.forEach(function (b) {
      b.addEventListener('click', async function (e) {
        e.stopPropagation();
        const id = b.getAttribute('data-id');
        S.periods = S.periods.filter(function (p) { return String(p.id) !== String(id); });
        await persistPeriodSlots();
        renderPeriodList();
      });
    });
  }

  async function loadPeriodSlots() {
    const institutionKey = getUserInstitutionKey();
    const fallback = readJsonLS(LS_PERIODS, []);

    if (!institutionKey) {
      S.periods = fallback;
      return;
    }

    try {
      const res = await InstitutionTimetableAPI.getPeriodSlots(institutionKey);
      const payload = (res && res.data) ? res.data : res;
      const periodSlots = Array.isArray(payload && payload.period_slots)
        ? payload.period_slots
        : (Array.isArray(payload && payload.data && payload.data.period_slots) ? payload.data.period_slots : []);
      S.periods = periodSlots;
      writeJsonLS(LS_PERIODS, periodSlots);
    } catch (_) {
      S.periods = fallback;
    }
  }

  async function persistPeriodSlots() {
    const institutionKey = getUserInstitutionKey();

    writeJsonLS(LS_PERIODS, S.periods);

    if (!institutionKey) {
      return;
    }

    try {
      await InstitutionTimetableAPI.updatePeriodSlots(institutionKey, {
        period_slots: S.periods
      });
    } catch (e) {
      toast((e && e.message) || 'Failed to save period slots to server. Saved locally only.', 'warning');
    }
  }

  async function createSchedule() {
    const courseId = value('ttCourseSelect');
    const day = value('ttDaySelect');
    const start = normalizeTime(value('ttStartTime'));
    const end = normalizeTime(value('ttEndTime'));
    const room = value('ttRoom').trim();
    const periodTag = value('ttPeriodTag').trim();

    if (!courseId || !day || !start || !end) {
      toast('Please select class-subject, day, and time.', 'warning');
      return;
    }
    if (!isEndAfterStart(start, end)) {
      toast('End time must be after start time.', 'warning');
      return;
    }

    // Mirror DB unique key (course_id, day_of_week, start_time, end_time)
    const dayNorm = titleCaseDay(day);
    const alreadyExists = S.schedules.some(function (r) {
      return String(r.course_id) === String(courseId)
        && titleCaseDay(r.day_of_week) === dayNorm
        && normalizeTime(r.start_time || '') === start
        && normalizeTime(r.end_time || '') === end;
    });
    if (alreadyExists) {
      toast('This exact schedule slot already exists for the selected class-subject.', 'warning');
      return;
    }

    try {
      const payload = {
        day_of_week: day,
        start_time: start,
        end_time: end,
      };
      if (room) {
        payload.room = room;
        payload.room_name = room;
      }
      if (periodTag) payload.period_label = periodTag;

      const res = await ClassScheduleAPI.createForCourse(courseId, payload);
      const scheduleId = res && res.data ? (res.data.schedule_id || null) : null;

      const cs = S.coursesById.get(String(courseId)) || {};
      S.schedules.push({
        schedule_id: scheduleId || Date.now(),
        course_id: Number(courseId),
        day_of_week: day,
        start_time: start,
        end_time: end,
        period_label: periodTag,
        room_name: room,
        class_id: cs.class_id,
        class_name: cs.class_name || getClassName(cs.class_id),
        teacher_id: cs.teacher_id,
        teacher_name: cs.teacher_name || getTeacherName(cs.teacher_id),
        subject_name: cs.subject_name || cs.course_name || 'Subject',
      });

      applyFilters();
      renderAll();
      toast('Schedule created successfully', 'success');
    } catch (e) {
      const rawMsg = (e && e.message) ? String(e.message) : '';
      if (/duplicate entry|integrity constraint|1062/i.test(rawMsg)) {
        toast('Duplicate schedule: this course already has the same day and time slot.', 'warning');
        return;
      }
      const msg = rawMsg || 'Failed to create schedule';
      toast(msg, 'error');
    }
  }

  function openImportModal() {
    ensureImportUi();
    S.importRows = [];

    const fi = document.getElementById('ttImportFileInput');
    if (fi) fi.value = '';

    hideEl('ttImportPreview');
    hideEl('ttImportErrors');

    const btn = document.getElementById('ttImportConfirmBtn');
    if (btn) btn.disabled = true;
    setElText('ttImportConfirmText', 'Import');
    hideEl('ttImportConfirmSpinner');

    openOverlay('ttImportModalOverlay');
  }

  function closeImportModal() {
    closeOverlay('ttImportModalOverlay');
  }

  function closeImportResults() {
    closeOverlay('ttImportResultsOverlay');
  }

  function ensureImportUi() {
    if (document.getElementById('ttImportModalOverlay')) return;

    const modal = document.createElement('div');
    modal.id = 'ttImportModalOverlay';
    modal.style.position = 'fixed';
    modal.style.inset = '0';
    modal.style.display = 'none';
    modal.style.alignItems = 'center';
    modal.style.justifyContent = 'center';
    modal.style.background = 'rgba(15, 23, 42, 0.55)';
    modal.style.zIndex = '3200';
    modal.innerHTML = ''
      + '<div style="width:min(760px,94vw);max-height:88vh;overflow:auto;background:#fff;border-radius:14px;box-shadow:0 20px 45px rgba(2,6,23,.25)">'
      + '<div style="padding:12px 14px;border-bottom:1px solid #e2e8f0;display:flex;align-items:center;justify-content:space-between">'
      + '<strong style="font-size:1rem;color:#0f172a"><i class="fas fa-file-import" style="margin-right:6px;color:#2563eb"></i>Import Timetable CSV</strong>'
      + '<button id="ttImportModalClose" class="btn btn-sm btn-outline" type="button">Close</button>'
      + '</div>'
      + '<div style="padding:14px;display:grid;gap:10px">'
      + '<div id="ttImportDropZone" style="border:2px dashed #cbd5e1;border-radius:10px;padding:16px;text-align:center;background:#f8fafc;cursor:pointer">'
      + '<div style="font-weight:600;color:#334155">Drop CSV here or click to select</div>'
      + '<div style="font-size:.82rem;color:#64748b;margin-top:4px">Expected columns: course_id, day_of_week, start_time, end_time, room, period_label</div>'
      + '<div style="font-size:.8rem;color:#64748b;margin-top:2px">Alternative mapping: class_name + subject_name (if course_id not provided)</div>'
      + '</div>'
      + '<input id="ttImportFileInput" type="file" accept=".csv" style="display:none">'
      + '<div style="font-size:.82rem;color:#475569">Need a sample? <a href="#" id="ttImportTemplateLink">Download template</a></div>'
      + '<div id="ttImportPreview" style="display:none;border:1px solid #e2e8f0;border-radius:10px;padding:10px;background:#fff">'
      + '<div><strong id="ttImportFileName"></strong></div>'
      + '<div id="ttImportRowCount" style="font-size:.82rem;color:#64748b"></div>'
      + '</div>'
      + '<div id="ttImportErrors" style="display:none;border:1px solid #fecaca;background:#fef2f2;color:#b91c1c;border-radius:10px;padding:10px;font-size:.82rem"></div>'
      + '<div style="display:flex;justify-content:flex-end;gap:8px">'
      + '<button id="ttImportCancelBtn" type="button" class="btn btn-sm btn-outline">Cancel</button>'
      + '<button id="ttImportConfirmBtn" type="button" class="btn btn-sm btn-primary" disabled>'
      + '<span id="ttImportConfirmSpinner" style="display:none"><i class="fas fa-spinner fa-spin"></i> </span>'
      + '<span id="ttImportConfirmText">Import</span>'
      + '</button>'
      + '</div>'
      + '</div>'
      + '</div>';

    const results = document.createElement('div');
    results.id = 'ttImportResultsOverlay';
    results.style.position = 'fixed';
    results.style.inset = '0';
    results.style.display = 'none';
    results.style.alignItems = 'center';
    results.style.justifyContent = 'center';
    results.style.background = 'rgba(15, 23, 42, 0.55)';
    results.style.zIndex = '3200';
    results.innerHTML = ''
      + '<div style="width:min(860px,95vw);max-height:88vh;overflow:auto;background:#fff;border-radius:14px;box-shadow:0 20px 45px rgba(2,6,23,.25)">'
      + '<div style="padding:12px 14px;border-bottom:1px solid #e2e8f0;display:flex;align-items:center;justify-content:space-between">'
      + '<strong style="font-size:1rem;color:#0f172a"><i class="fas fa-list-check" style="margin-right:6px;color:#2563eb"></i>Import Results</strong>'
      + '<button id="ttImportResultsClose" class="btn btn-sm btn-outline" type="button">Close</button>'
      + '</div>'
      + '<div style="padding:12px 14px;display:grid;gap:10px">'
      + '<div id="ttImportResultsSummary" style="display:flex;gap:8px;flex-wrap:wrap"></div>'
      + '<div style="border:1px solid #e2e8f0;border-radius:10px;overflow:auto">'
      + '<table style="width:100%;border-collapse:collapse;font-size:.83rem">'
      + '<thead><tr style="background:#f8fafc"><th style="text-align:left;padding:8px">#</th><th style="text-align:left;padding:8px">Row</th><th style="text-align:left;padding:8px">Status</th><th style="text-align:left;padding:8px">Message</th></tr></thead>'
      + '<tbody id="ttImportResultsBody"></tbody>'
      + '</table>'
      + '</div>'
      + '<div style="display:flex;justify-content:flex-end"><button id="ttImportResultsDoneBtn" type="button" class="btn btn-sm btn-primary">Done</button></div>'
      + '</div>'
      + '</div>';

    document.body.appendChild(modal);
    document.body.appendChild(results);

    on('ttImportDropZone', 'click', function () {
      const input = document.getElementById('ttImportFileInput');
      if (input) input.click();
    });
    on('ttImportFileInput', 'change', function (e) {
      handleImportFile(e.target && e.target.files ? e.target.files[0] : null);
    });
    on('ttImportTemplateLink', 'click', function (e) {
      e.preventDefault();
      downloadTimetableCsvTemplate();
    });
    on('ttImportConfirmBtn', 'click', confirmImport);
    on('ttImportCancelBtn', 'click', closeImportModal);
    on('ttImportModalClose', 'click', closeImportModal);
    on('ttImportResultsClose', 'click', closeImportResults);
    on('ttImportResultsDoneBtn', 'click', closeImportResults);

    const dz = document.getElementById('ttImportDropZone');
    if (dz) {
      dz.addEventListener('dragover', function (e) {
        e.preventDefault();
        dz.style.borderColor = '#2563eb';
      });
      dz.addEventListener('dragleave', function () {
        dz.style.borderColor = '#cbd5e1';
      });
      dz.addEventListener('drop', function (e) {
        e.preventDefault();
        dz.style.borderColor = '#cbd5e1';
        handleImportFile(e.dataTransfer && e.dataTransfer.files ? e.dataTransfer.files[0] : null);
      });
    }

    const modalOverlay = document.getElementById('ttImportModalOverlay');
    if (modalOverlay) {
      modalOverlay.addEventListener('click', function (e) {
        if (e.target === modalOverlay) closeImportModal();
      });
    }

    const resultOverlay = document.getElementById('ttImportResultsOverlay');
    if (resultOverlay) {
      resultOverlay.addEventListener('click', function (e) {
        if (e.target === resultOverlay) closeImportResults();
      });
    }
  }

  function handleImportFile(file) {
    if (!file) return;
    if (!String(file.name || '').toLowerCase().endsWith('.csv')) {
      toast('Please choose a CSV file.', 'error');
      return;
    }

    const reader = new FileReader();
    reader.onload = function (e) {
      const parsed = parseCsv((e && e.target && e.target.result) ? e.target.result : '');
      S.importRows = parsed.rows;

      setElText('ttImportFileName', file.name);
      setElText('ttImportRowCount', parsed.rows.length + ' row' + (parsed.rows.length === 1 ? '' : 's') + ' found');
      showEl('ttImportPreview');

      const errEl = document.getElementById('ttImportErrors');
      if (errEl && parsed.errors.length) {
        errEl.innerHTML = parsed.errors.map(esc).join('<br>');
        showEl('ttImportErrors');
      } else {
        hideEl('ttImportErrors');
      }

      const btn = document.getElementById('ttImportConfirmBtn');
      if (btn) btn.disabled = parsed.rows.length === 0;
    };
    reader.readAsText(file);
  }

  async function confirmImport() {
    if (!S.importRows.length) return;

    const btn = document.getElementById('ttImportConfirmBtn');
    if (btn) btn.disabled = true;
    showEl('ttImportConfirmSpinner');
    setElText('ttImportConfirmText', 'Importing...');

    const validDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const results = [];
    let successCount = 0;

    for (let i = 0; i < S.importRows.length; i++) {
      const row = Object.assign({}, S.importRows[i]);
      const rowName = row.class_name && row.subject_name
        ? (row.class_name + ' - ' + row.subject_name)
        : ('Row ' + (i + 2));

      let courseId = row.course_id != null ? String(row.course_id).trim() : '';
      if (!courseId && row.class_name && row.subject_name) {
        const classNeedle = String(row.class_name).trim().toLowerCase();
        const subjectNeedle = String(row.subject_name).trim().toLowerCase();
        const match = S.classSubjects.find(function (cs) {
          const csClass = String(cs.class_name || '').trim().toLowerCase();
          const csSubject = String(cs.subject_name || cs.course_name || '').trim().toLowerCase();
          return csClass === classNeedle && csSubject === subjectNeedle;
        });
        if (match && match.course_id != null) courseId = String(match.course_id);
      }

      if (!courseId) {
        results.push({ name: rowName, status: 'failed', reason: 'Missing or unresolved course_id (or class_name + subject_name).' });
        continue;
      }

      const day = titleCaseDay(row.day_of_week || row.day || '');
      const start = normalizeTime(row.start_time || row.start || '');
      const end = normalizeTime(row.end_time || row.end || '');
      const room = String(row.room || row.room_name || '').trim();
      const periodLabel = String(row.period_label || row.period || '').trim();

      if (!day || validDays.indexOf(day) === -1) {
        results.push({ name: rowName, status: 'failed', reason: 'Invalid day_of_week.' });
        continue;
      }
      if (!start || !end) {
        results.push({ name: rowName, status: 'failed', reason: 'Missing start_time or end_time.' });
        continue;
      }
      if (!isEndAfterStart(start, end)) {
        results.push({ name: rowName, status: 'failed', reason: 'end_time must be after start_time.' });
        continue;
      }

      const payload = {
        day_of_week: day,
        start_time: start,
        end_time: end,
      };
      if (room) {
        payload.room = room;
        payload.room_name = room;
      }
      if (periodLabel) payload.period_label = periodLabel;

      try {
        const res = await ClassScheduleAPI.createForCourse(encodeURIComponent(courseId), payload);
        if (res && res.success !== false) {
          successCount++;
          results.push({ name: rowName, status: 'success', reason: '' });
        } else {
          results.push({ name: rowName, status: 'failed', reason: (res && res.message) ? String(res.message) : 'Unknown error' });
        }
      } catch (err) {
        const rawMsg = (err && err.message) ? String(err.message) : '';
        const duplicate = (err && err.status === 409)
          || /duplicate|duplicate entry|integrity constraint|1062|already exists/i.test(rawMsg);
        results.push({
          name: rowName,
          status: duplicate ? 'skipped' : 'failed',
          reason: rawMsg || 'Request failed'
        });
      }
    }

    hideEl('ttImportConfirmSpinner');
    setElText('ttImportConfirmText', 'Import');
    if (btn) btn.disabled = false;

    closeImportModal();
    if (successCount > 0) {
      await loadSchedules();
      applyFilters();
      renderAll();
    }
    showImportResults(results);
  }

  function showImportResults(results) {
    const success = results.filter(function (r) { return r.status === 'success'; }).length;
    const failed = results.filter(function (r) { return r.status === 'failed'; }).length;
    const skipped = results.filter(function (r) { return r.status === 'skipped'; }).length;

    const summaryEl = document.getElementById('ttImportResultsSummary');
    if (summaryEl) {
      summaryEl.innerHTML = ''
        + '<span style="display:inline-flex;align-items:center;gap:.35rem;background:#dcfce7;color:#166534;border-radius:999px;padding:.25rem .7rem;font-size:.78rem;font-weight:600"><i class="fas fa-check-circle"></i> ' + success + ' Successful</span>'
        + (skipped ? '<span style="display:inline-flex;align-items:center;gap:.35rem;background:#fef9c3;color:#854d0e;border-radius:999px;padding:.25rem .7rem;font-size:.78rem;font-weight:600"><i class="fas fa-minus-circle"></i> ' + skipped + ' Skipped</span>' : '')
        + (failed ? '<span style="display:inline-flex;align-items:center;gap:.35rem;background:#fee2e2;color:#991b1b;border-radius:999px;padding:.25rem .7rem;font-size:.78rem;font-weight:600"><i class="fas fa-times-circle"></i> ' + failed + ' Failed</span>' : '')
        + '<span style="display:inline-flex;align-items:center;gap:.35rem;background:#f8fafc;color:#64748b;border-radius:999px;padding:.25rem .7rem;font-size:.78rem"><i class="fas fa-list"></i> ' + results.length + ' Total</span>';
    }

    const body = document.getElementById('ttImportResultsBody');
    if (body) {
      body.innerHTML = results.map(function (r, i) {
        const ok = r.status === 'success';
        const skippedRow = r.status === 'skipped';
        const color = ok ? '#15803d' : (skippedRow ? '#854d0e' : '#b91c1c');
        const bg = ok ? '#f8fff9' : (skippedRow ? '#fffbeb' : '#fff7f7');
        const label = ok ? 'Created' : (skippedRow ? 'Skipped' : 'Failed');
        return '<tr style="background:' + bg + ';border-bottom:1px solid #e2e8f0">'
          + '<td style="padding:8px;color:#64748b">' + (i + 2) + '</td>'
          + '<td style="padding:8px;font-weight:600">' + esc(r.name || '') + '</td>'
          + '<td style="padding:8px;color:' + color + ';font-weight:600">' + esc(label) + '</td>'
          + '<td style="padding:8px;color:' + (ok ? '#64748b' : color) + '">' + esc(r.reason || '-') + '</td>'
          + '</tr>';
      }).join('');
    }

    openOverlay('ttImportResultsOverlay');
  }

  function downloadTimetableCsvTemplate() {
    const headers = 'course_id,class_name,subject_name,day_of_week,start_time,end_time,room,period_label';
    const first = S.classSubjects && S.classSubjects.length ? S.classSubjects[0] : null;
    const sampleCourseId = first && first.course_id != null ? String(first.course_id) : '';
    const sampleClassName = first ? String(first.class_name || 'SHS 1 Science A') : 'SHS 1 Science A';
    const sampleSubjectName = first ? String(first.subject_name || first.course_name || 'Mathematics') : 'Mathematics';
    const sample = [sampleCourseId, sampleClassName, sampleSubjectName, 'Monday', '08:00', '08:45', 'Room A1', 'Period 1'].join(',');
    const help = '# Use course_id directly, or leave it blank and provide class_name + subject_name for matching.';
    const content = [help, headers, sample].join('\n');
    downloadCsv(content, 'timetable_import_template.csv');
  }

  function parseCsv(text) {
    const lines = String(text || '').trim().split(/\r?\n/);
    const errors = [];
    if (lines.length < 2) {
      return { rows: [], errors: ['CSV file appears empty.'] };
    }

    const headerLine = lines.find(function (l) { return !String(l).trimStart().startsWith('#'); });
    if (!headerLine) {
      return { rows: [], errors: ['CSV header row not found.'] };
    }

    const headers = headerLine.split(',').map(function (h) {
      return String(h || '').trim().replace(/^"|"$/g, '').toLowerCase().replace(/\s+/g, '_');
    });
    const startIdx = lines.indexOf(headerLine) + 1;
    const rows = [];

    for (let i = startIdx; i < lines.length; i++) {
      const raw = String(lines[i] || '');
      if (!raw.trim() || raw.trimStart().startsWith('#')) continue;
      const cols = raw.split(',').map(function (c) {
        return String(c || '').trim().replace(/^"|"$/g, '');
      });
      const row = {};
      headers.forEach(function (h, idx) {
        row[h] = cols[idx] != null ? cols[idx] : '';
      });
      rows.push(row);
    }

    return { rows: rows, errors: errors };
  }

  function downloadCsv(content, filename) {
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function showEl(id) {
    const el = document.getElementById(id);
    if (el) el.style.display = '';
  }

  function hideEl(id) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  function setElText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  function openOverlay(id) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'flex';
  }

  function closeOverlay(id) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  async function loadPublishState() {
    const institutionKey = getUserInstitutionKey();
    if (!institutionKey) {
      S.isPublished = false;
      return;
    }

    try {
      const res = await InstitutionTimetableAPI.getPublishState(institutionKey);
      const payload = (res && res.data) ? res.data : res;
      const stateValue = payload && Object.prototype.hasOwnProperty.call(payload, 'is_timetable_published')
        ? payload.is_timetable_published
        : (payload && payload.data && Object.prototype.hasOwnProperty.call(payload.data, 'is_timetable_published')
          ? payload.data.is_timetable_published
          : undefined);

      if (typeof stateValue === 'boolean') {
        S.isPublished = stateValue;
      } else if (typeof stateValue === 'number') {
        S.isPublished = stateValue === 1;
      } else if (typeof stateValue === 'string') {
        const raw = stateValue.trim().toLowerCase();
        S.isPublished = raw === '1' || raw === 'true';
      } else {
        S.isPublished = false;
      }
    } catch (_) {
      S.isPublished = false;
    }
  }

  function isPublished() {
    return Boolean(S.isPublished);
  }

  async function setPublishState(value) {
    const institutionKey = getUserInstitutionKey();
    if (!institutionKey) {
      throw new Error('Institution context not found');
    }

    await InstitutionTimetableAPI.updatePublishState(institutionKey, {
      is_timetable_published: Boolean(value)
    });

    S.isPublished = Boolean(value);
  }

  function renderPublishState() {
    const published = isPublished();
    setText('ttPublishState', published ? 'Published' : 'Draft');

    const publishBtn = document.getElementById('ttPublishBtn');
    const unpublishBtn = document.getElementById('ttUnpublishBtn');

    if (publishBtn) {
      publishBtn.disabled = published;
      publishBtn.style.display = published ? 'none' : '';
      publishBtn.setAttribute('aria-hidden', published ? 'true' : 'false');
    }

    if (unpublishBtn) {
      unpublishBtn.disabled = !published;
      unpublishBtn.style.display = published ? '' : 'none';
      unpublishBtn.setAttribute('aria-hidden', published ? 'false' : 'true');
    }

    renderTable();
  }


  // =========================
  // GRID TIMETABLE (aSc-style)
  // =========================
  const TT_GRID_DEFAULTS = {
    titleTemplate: 'TIMETABLE FOR {academicYear}',
    schoolName: '',
    schoolAddress: '',
    lmsName: 'LMS Timetable',
    paper: 'A4 landscape',
    days: [
      { key: 'Monday', label: 'Mo' },
      { key: 'Tuesday', label: 'Tu' },
      { key: 'Wednesday', label: 'We' },
      { key: 'Thursday', label: 'Th' },
      { key: 'Friday', label: 'Fr' }
    ]
  };

  function ttGridSettings() {
    const yearText = (document.getElementById('ttAcademicYear')?.selectedOptions?.[0]?.textContent || '').trim();
    const semText = (document.getElementById('ttSemester')?.selectedOptions?.[0]?.textContent || '').trim();
    const academicYear = [yearText, semText].filter(Boolean).join(' / ') || new Date().getFullYear();
    return Object.assign({}, TT_GRID_DEFAULTS, { academicYear });
  }

  function ttNormDay(v) {
    const raw = String(v || '').trim().toLowerCase();
    if (!raw) return '';
    const map = { monday:'Monday', mon:'Monday', mo:'Monday', '1':'Monday',
      tuesday:'Tuesday', tue:'Tuesday', tues:'Tuesday', tu:'Tuesday', '2':'Tuesday',
      wednesday:'Wednesday', wed:'Wednesday', we:'Wednesday', '3':'Wednesday',
      thursday:'Thursday', thu:'Thursday', thur:'Thursday', thurs:'Thursday', th:'Thursday', '4':'Thursday',
      friday:'Friday', fri:'Friday', fr:'Friday', '5':'Friday',
      saturday:'Saturday', sat:'Saturday', sa:'Saturday', '6':'Saturday',
      sunday:'Sunday', sun:'Sunday', su:'Sunday', '7':'Sunday' };
    return map[raw] || (raw.charAt(0).toUpperCase() + raw.slice(1));
  }

  function ttTimeToMin(v) {
    if (v == null || v === '') return NaN;
    const s = String(v).trim();
    const ampm = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*([AP]M)$/i);
    if (ampm) {
      let h = parseInt(ampm[1], 10);
      const m = parseInt(ampm[2], 10);
      const ap = ampm[3] ? (ampm[4] ? ampm[4].toUpperCase() : '') : (ampm[4] ? ampm[4].toUpperCase() : '');
      // groups: 1=h,2=m,3=ss optional,4=AMPM
      const ap2 = String(ampm[4] || '').toUpperCase();
      if (ap2 === 'PM' && h < 12) h += 12;
      if (ap2 === 'AM' && h === 12) h = 0;
      return h * 60 + m;
    }
    const m24 = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/);
    if (m24) return parseInt(m24[1], 10) * 60 + parseInt(m24[2], 10);
    return NaN;
  }

  function ttMinToLabel(min) {
    if (!Number.isFinite(min)) return '';
    const h = Math.floor(min / 60);
    const m = min % 60;
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
  }

  function ttEscape(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function ttClassGroup(className) {
    const s = String(className || '');
    let m = s.match(/\b(?:SHS|JHS|FORM|GRADE|YEAR|Y)\s*([0-9]+)/i);
    if (m) return 'F' + m[1];
    m = s.match(/\b([0-9]+)\s*(?:[A-Z]|$)/);
    if (m) return 'F' + m[1];
    return '';
  }

  function ttShortClass(name) {
    const s = String(name || '').trim();
    if (!s) return '-';
    // common forms: SHS 3 VISUAL ART 1 => 3V1, SHS 3 SCIENCE => 3SC
    let m = s.match(/\b(?:SHS|JHS|FORM|GRADE|YEAR)\s*([0-9]+)\s+(.+)$/i);
    if (m) {
      const n = m[1];
      const rest = m[2].trim();
      const words = rest.split(/\s+/).filter(Boolean);
      if (words.length === 1) {
        const w = words[0];
        const code = /^[A-Z0-9]+$/i.test(w) && w.length <= 4 ? w.toUpperCase() : w.slice(0, 2).toUpperCase();
        return n + code;
      }
      const last = words[words.length - 1];
      if (/^[0-9]+$/.test(last) && words.length > 1) {
        if (words.length - 1 >= 2) return n + words[0].charAt(0).toUpperCase() + last;
        const prefix = words.slice(0, -1).map(function(w){ return w.charAt(0).toUpperCase(); }).join('');
        return n + prefix + last;
      }
      const letters = words.map(function (w) {
        if (/^[0-9]+$/.test(w)) return w;
        return w.charAt(0).toUpperCase();
      }).join('');
      return n + letters;
    }
    // fallback: initials + numbers
    const parts = s.split(/\s+/).filter(Boolean);
    const initials = parts.map(function (p) { return /[0-9]/.test(p) ? p : p.charAt(0).toUpperCase(); }).join('');
    return initials.slice(0, 8) || s.slice(0, 8).toUpperCase();
  }

  function ttShortTeacher(name) {
    const s = String(name || '').trim();
    if (!s) return '-';
    const parts = s.split(/\s+/).filter(Boolean);
    if (parts.length === 1) return parts[0].toUpperCase();
    const last = parts[parts.length - 1].toUpperCase();
    const initials = parts.slice(0, -1).map(function (p) { return p.charAt(0).toUpperCase() + '.'; }).join(' ');
    return (initials + ' ' + last).trim();
  }

  function ttShortSubject(name) {
    const s = String(name || '').trim();
    if (!s) return '-';
    if (s.length <= 18) return s.toUpperCase();
    // keep meaningful short form
    const parts = s.split(/\s+/).filter(Boolean);
    if (parts.length === 1) return s.slice(0, 18).toUpperCase();
    const stop = { 'AND':1,'OF':1,'THE':1,'FOR':1,'IN':1,'A':1 };
    const abbr = parts.filter(function(p){ return !stop[p.toUpperCase()]; }).map(function(p){
      if (/^[0-9]+$/.test(p)) return p;
      return p.length <= 4 ? p.toUpperCase() : p.charAt(0).toUpperCase();
    }).join('');
    return (abbr || s.slice(0, 18)).toUpperCase();
  }

  function ttIsBreakPeriod(p) {
    const type = String(p.type || p.period_type || '').toLowerCase();
    if (type === 'break' || type === 'recess') return true;
    if (type === 'lesson' || type === 'period') return false;
    const label = String(p.label || p.period_label || p.name || '').toLowerCase();
    return /\b(break|breakfast|lunch|recess|assembly|snack|worship)\b/.test(label);
  }

  function ttPeriodAppliesTo(p) {
    const v = p.appliesTo || p.applies_to || p.forms || p.groups;
    if (Array.isArray(v)) return v.map(function(x){ return String(x).toUpperCase().trim(); }).filter(Boolean);
    if (typeof v === 'string' && v.trim()) return v.split(/[ ,/|]+/).map(function(x){ return x.toUpperCase().trim(); }).filter(Boolean);
    return []; // empty = all
  }

  function ttBuildPeriods(settings, lessons) {
    const configured = Array.isArray(S.periods) ? S.periods.slice() : [];
    const days = (settings.days || TT_GRID_DEFAULTS.days).map(function(d){
      return { key: ttNormDay(d.key || d), label: String(d.label || d.short || ttNormDay(d.key || d)).slice(0,3) };
    }).filter(function(d){ return d.key; });

    let periods = [];
    if (configured.length) {
      periods = configured.map(function(p, idx) {
        const start = normalizeTime(p.start_time || p.start || '');
        const end = normalizeTime(p.end_time || p.end || '');
        return {
          id: String(p.id || ('P' + (idx+1))),
          label: String(p.label || p.period_label || p.name || ('Period ' + (idx+1))),
          start: start,
          end: end,
          startMin: ttTimeToMin(start),
          endMin: ttTimeToMin(end),
          isBreak: ttIsBreakPeriod(p),
          appliesTo: ttPeriodAppliesTo(p),
          _idx: idx
        };
      }).filter(function(p){ return p.start && p.end && Number.isFinite(p.startMin) && Number.isFinite(p.endMin) && p.endMin > p.startMin; });
      periods.sort(function(a,b){ return a.startMin - b.startMin || a.endMin - b.endMin || a._idx - b._idx; });
    }

    // Auto mode if no usable periods
    if (!periods.length) {
      const uniq = new Map();
      lessons.forEach(function(l){
        const st = normalizeTime(l.start_time || l.start || '');
        const en = normalizeTime(l.end_time || l.end || '');
        const sm = ttTimeToMin(st), em = ttTimeToMin(en);
        if (!st || !en || !Number.isFinite(sm) || !Number.isFinite(em) || em <= sm) return;
        const key = st + '|' + en;
        if (!uniq.has(key)) uniq.set(key, { start: st, end: en, startMin: sm, endMin: em });
      });
      const auto = Array.from(uniq.values()).sort(function(a,b){ return a.startMin - b.startMin || a.endMin - b.endMin; });
      periods = auto.map(function(p, idx){
        return { id:'A'+(idx+1), label:String(idx+1), start:p.start, end:p.end, startMin:p.startMin, endMin:p.endMin, isBreak:false, appliesTo:[], _idx:idx };
      });
    }

    // Absolute fallback: never render with zero period columns.
    if (!periods.length) {
      const validStarts = [];
      const validEnds = [];
      lessons.forEach(function(l){
        const sm = ttTimeToMin(normalizeTime(l.start_time || l.start || ''));
        const em = ttTimeToMin(normalizeTime(l.end_time || l.end || ''));
        if (Number.isFinite(sm)) validStarts.push(sm);
        if (Number.isFinite(em)) validEnds.push(em);
      });
      if (validStarts.length && validEnds.length) {
        const minS = Math.min.apply(null, validStarts);
        const maxE = Math.max.apply(null, validEnds);
        if (Number.isFinite(minS) && Number.isFinite(maxE) && maxE > minS) {
          periods = [{ id:'A1', label:'1', start:ttMinToLabel(minS), end:ttMinToLabel(maxE), startMin:minS, endMin:maxE, isBreak:false, appliesTo:[], _idx:0 }];
        }
      }
    }

    return { days: days, periods: periods, auto: configured.length === 0 || !configured.length };
  }

  function ttLessonMatchesPeriod(lesson, period) {
    const ls = ttTimeToMin(lesson.start_time);
    const le = ttTimeToMin(lesson.end_time);
    if (!Number.isFinite(ls) || !Number.isFinite(le) || !Number.isFinite(period.startMin) || !Number.isFinite(period.endMin)) return false;
    // lesson covers this period (allow 1 min tolerance)
    return ls <= period.startMin + 1 && le >= period.endMin - 1;
  }

  function ttColumnApplies(period, group) {
    if (period.isBreak) return true;
    if (!period.appliesTo || !period.appliesTo.length) return true;
    if (!group) return true;
    const g = String(group).toUpperCase();
    return period.appliesTo.some(function(a){ return String(a).toUpperCase() === g; });
  }

  function ttOwnerKey(lesson, view) {
    if (view === 'teacher') return 't:' + String(lesson.teacher_id || lesson.teacher_name || 'unassigned');
    if (view === 'room') return 'r:' + String(lesson.room_name || 'No room');
    return 'c:' + String(lesson.class_id || lesson.class_name || 'unassigned');
  }

  function ttOwnerTitle(lesson, view) {
    if (view === 'teacher') return String(lesson.teacher_name || 'Unassigned Teacher').toUpperCase();
    if (view === 'room') return String(lesson.room_name || 'No Room').toUpperCase();
    return String(lesson.class_name || getClassName(lesson.class_id) || 'Unassigned Class').toUpperCase();
  }

  function ttCellMainLabel(lesson, view) {
    if (view === 'teacher') return ttShortClass(lesson.class_name || getClassName(lesson.class_id));
    if (view === 'room') return ttShortClass(lesson.class_name || getClassName(lesson.class_id));
    return ttShortTeacher(lesson.teacher_name);
  }

  function ttCellTopLabel(lesson) { return ttShortSubject(lesson.subject_name || lesson.subject || ''); }
  function ttCellBottomLabel(lesson, view) {
    if (view === 'room') return ttShortTeacher(lesson.teacher_name);
    return String(lesson.room_name || '').trim();
  }

  function ttCombineKey(lesson, view) {
    // combine classes sharing same teacher+subject+time in teacher/room view? spec says teacher view combines same teacher,subject,day,time
    if (view === 'teacher') {
      return [ttNormDay(lesson.day_of_week), normalizeTime(lesson.start_time), normalizeTime(lesson.end_time), String(lesson.subject_name||''), String(lesson.room_name||'')].join('|');
    }
    return null;
  }

  function buildTimetableGrid(lessons, settings, view) {
    const built = ttBuildPeriods(settings, lessons);
    const days = built.days;
    const periods = built.periods;
    const unplaced = [];
    const owners = new Map();

    // normalize and group by owner
    lessons.forEach(function(raw){
      const lesson = Object.assign({}, raw);
      lesson.day_of_week = ttNormDay(raw.day_of_week || raw.day);
      lesson.start_time = normalizeTime(raw.start_time || raw.start || '');
      lesson.end_time = normalizeTime(raw.end_time || raw.end || '');
      lesson.class_name = raw.class_name || getClassName(raw.class_id);
      lesson.teacher_name = raw.teacher_name || getTeacherName(raw.teacher_id);
      lesson.subject_name = raw.subject_name || raw.subject || '';
      lesson.room_name = raw.room_name || raw.room || raw.venue || '';

      const ownerKey = ttOwnerKey(lesson, view);
      if (!owners.has(ownerKey)) {
        owners.set(ownerKey, { key: ownerKey, title: ttOwnerTitle(lesson, view), lessons: [], sample: lesson });
      }
      owners.get(ownerKey).lessons.push(lesson);
    });

    // build grid per owner
    const models = [];
    owners.forEach(function(owner){
      const groups = {};
      owner.lessons.forEach(function(l){ const g = ttClassGroup(l.class_name); if (g) groups[g] = true; });
      const groupList = Object.keys(groups);
      const group = groupList.length === 1 ? groupList[0] : '';
      // Show all configured/auto period columns. Do NOT filter by form/group (SHS3 can have F1-time lessons).
      const cols = periods.map(function(p, idx){
        return Object.assign({}, p, { _pidx: idx, visible: true });
      });

      // create empty cell matrix
      const rows = days.map(function(day){
        return { day: day, cells: cols.map(function(){ return { items: [], covered: false, colspan: 1, rowspan: 1, isBreak: false }; }) };
      });

      // mark break columns
      rows.forEach(function(row){
        row.cells.forEach(function(cell, ci){ cell.isBreak = !!cols[ci].isBreak; });
      });

      // place lessons
      owner.lessons.forEach(function(lesson){
        const dayIndex = days.findIndex(function(d){ return d.key === lesson.day_of_week; });
        if (dayIndex < 0) { unplaced.push(Object.assign({ reason:'Unknown day' }, lesson)); return; }
        const ls = ttTimeToMin(lesson.start_time);
        const le = ttTimeToMin(lesson.end_time);
        if (!Number.isFinite(ls) || !Number.isFinite(le)) { unplaced.push(Object.assign({ reason:'Invalid time' }, lesson)); return; }

        // find matching lesson columns (non-break)
        const lessonGroup = ttClassGroup(lesson.class_name);
        function colMatchScore(col) {
          if (!col.appliesTo || !col.appliesTo.length) return 2; // generic
          if (!lessonGroup) return 1;
          return col.appliesTo.map(function(a){return String(a).toUpperCase();}).indexOf(lessonGroup.toUpperCase()) >= 0 ? 3 : 0;
        }
        const matched = [];
        cols.forEach(function(col, ci){
          if (col.isBreak) return;
          if (ttLessonMatchesPeriod(lesson, col)) matched.push(ci);
        });
        // if multiple columns match same time window (e.g. F1 and F2&3 variants), prefer group-specific
        if (matched.length > 1) {
          const hasSpecific = matched.some(function(ci){ return colMatchScore(cols[ci]) === 3; });
          if (hasSpecific) {
            const filtered = matched.filter(function(ci){ const sc = colMatchScore(cols[ci]); return sc === 3 || sc === 2; });
            if (filtered.length) { matched.length = 0; filtered.forEach(function(x){ matched.push(x); }); }
          }
        }
        if (!matched.length) {
          // fallback: overlap by any amount > 0
          cols.forEach(function(col, ci){
            if (col.isBreak) return;
            const overlapMin = Math.max(0, Math.min(le, col.endMin) - Math.max(ls, col.startMin));
            if (overlapMin > 0 && colMatchScore(col) > 0) matched.push(ci);
          });
          if (!matched.length) {
            cols.forEach(function(col, ci){
              if (col.isBreak) return;
              const overlapMin = Math.max(0, Math.min(le, col.endMin) - Math.max(ls, col.startMin));
              if (overlapMin > 0) matched.push(ci);
            });
          }
        }
        if (!matched.length) { unplaced.push(Object.assign({ reason:'No matching period' }, lesson)); return; }

        // split into contiguous segments separated by break columns or gaps
        const segments = [];
        let seg = [matched[0]];
        for (let i=1;i<matched.length;i++){
          const prev = matched[i-1];
          const cur = matched[i];
          let crossesBreak = false;
          for (let k=prev+1;k<cur;k++){ if (cols[k].isBreak) { crossesBreak = true; break; } }
          if (crossesBreak || cur !== prev+1) { segments.push(seg); seg = [cur]; }
          else seg.push(cur);
        }
        segments.push(seg);

        segments.forEach(function(indices){
          const cell = rows[dayIndex].cells[indices[0]];
          cell.items.push(lesson);
          cell._span = indices.length;
          // mark others as covered by this placement for this lesson segment
          for (let j=1;j<indices.length;j++) {
            rows[dayIndex].cells[indices[j]].coveredBy = rows[dayIndex].cells[indices[j]].coveredBy || [];
            rows[dayIndex].cells[indices[j]].coveredBy.push({ from: indices[0], lesson: lesson });
            rows[dayIndex].cells[indices[j]].covered = true;
          }
        });
      });

      // merge pass: set colspan for cells that start a contiguous same-items segment? No, we placed per lesson.
      // Instead compute colspan per cell based on contiguous coveredBy references to same origin and no intervening break.
      rows.forEach(function(row){
        for (let ci=0; ci<row.cells.length; ci++) {
          const cell = row.cells[ci];
          if (cell.covered || cell.isBreak) continue;
          if (!cell.items.length) continue;
          // determine colspan: count consecutive covered cells immediately after that are coveredBy this ci and not breaks
          let span = 1;
          for (let k=ci+1;k<row.cells.length;k++){
            const next = row.cells[k];
            if (next.isBreak) break;
            const coveredByThis = Array.isArray(next.coveredBy) && next.coveredBy.some(function(x){ return x.from === ci; });
            if (coveredByThis) { span++; next._hidden = true; } else break;
          }
          cell.colspan = span;
        }
      });

      // break rowspan
      const breakRowspan = rows.length;
      rows.forEach(function(row, ri){
        row.cells.forEach(function(cell, ci){
          if (!cols[ci].isBreak) return;
          if (ri === 0) { cell.rowspan = breakRowspan; cell._breakRender = true; }
          else { cell._hidden = true; }
        });
      });

      // combine/format items per visible cell
      rows.forEach(function(row){
        row.cells.forEach(function(cell){
          if (cell._hidden || cell.isBreak) return;
          if (!cell.items.length) return;
          // combine same teacher+subject+room+time in teacher view by class
          const grouped = [];
          cell.items.forEach(function(lesson){
            const key = (view === 'teacher')
              ? ['T', lesson.teacher_id, lesson.subject_name, lesson.start_time, lesson.end_time, lesson.room_name].join('|')
              : (view === 'room')
                ? ['R', lesson.room_name, lesson.subject_name, lesson.start_time, lesson.end_time, lesson.teacher_id].join('|')
                : ['C', lesson.class_id, lesson.subject_name, lesson.start_time, lesson.end_time, lesson.teacher_id].join('|');
            let g = grouped.find(function(x){ return x.key === key; });
            if (!g) { g = { key:key, items:[] }; grouped.push(g); }
            g.items.push(lesson);
          });
          cell.groups = grouped;
          // clash if multiple groups land in same cell
          cell.clash = grouped.length > 1;
        });
      });

      // collect clashes for this owner
      const clashes = [];
      rows.forEach(function(row){
        row.cells.forEach(function(cell, ci){
          if (cell._hidden || cell.isBreak || !cell.clash || !cell.groups) return;
          const col = cols[ci];
          const labels = [];
          cell.groups.forEach(function(g){
            g.items.forEach(function(it){
              labels.push((it.subject_name || 'Lesson') + ' (' + (it.day_of_week||'?') + ' ' + (it.start_time||'?') + '-' + (it.end_time||'?') + ', ' + (it.teacher_name||'') + ')');
            });
          });
          clashes.push({
            day: row.day.key,
            period: col ? (col.label + ' ' + col.start + '-' + col.end) : '',
            labels: labels
          });
        });
      });

      models.push({
        ownerKey: owner.key,
        title: owner.title,
        view: view,
        group: group,
        days: days,
        cols: cols,
        rows: rows,
        clashes: clashes
      });
    });

    // stable sort by title
    models.sort(function(a,b){ return a.title.localeCompare(b.title); });

    return { settings: settings, view: view, models: models, unplaced: unplaced, auto: built.auto };
  }

  function ttRenderGridHtml(gridModel, settings) {
    const view = gridModel.view;
    const title = String(settings.titleTemplate || TT_GRID_DEFAULTS.titleTemplate).replace('{academicYear}', settings.academicYear || '');
    const generated = new Date().toLocaleString();
    const schoolLine = [settings.schoolName, settings.schoolAddress].filter(Boolean).join(', ');

    function renderOwner(model) {
      const colCount = model.cols.length + 1;
      let html = '';
      html += '<section class="tt-page">';
      html += '<div class="tt-school">' + ttEscape(schoolLine || '') + '</div>';
      html += '<div class="tt-title">' + ttEscape(title) + '</div>';
      html += '<div class="tt-owner">' + ttEscape(model.title) + '</div>';
      html += '<table class="tt-grid" aria-label="Timetable">';
      html += '<thead><tr>';
      html += '<th class="tt-day-head"></th>';
      model.cols.forEach(function(col){
        const cls = col.isBreak ? 'tt-period-head tt-break-head' : 'tt-period-head';
        const label = col.isBreak ? ttEscape(col.label) : ttEscape(col.label);
        const time = ttEscape(col.start + ' - ' + col.end);
        html += '<th class="' + cls + '"><div class="tt-ph-label">' + label + '</div><div class="tt-ph-time">' + time + '</div></th>';
      });
      html += '</tr></thead>';
      html += '<tbody>';
      model.rows.forEach(function(row){
        html += '<tr>';
        html += '<th class="tt-day">' + ttEscape(row.day.label) + '</th>';
        row.cells.forEach(function(cell, ci){
          if (cell._hidden) return;
          const col = model.cols[ci];
          if (col.isBreak) {
            html += '<td class="tt-break" rowspan="' + (cell.rowspan || model.rows.length) + '"></td>';
            return;
          }
          const classes = ['tt-cell'];
          if (cell.clash) classes.push('tt-clash');
          if (!cell.items || !cell.items.length) classes.push('tt-empty-cell');
          const colspan = cell.colspan > 1 ? ' colspan="' + cell.colspan + '"' : '';
          html += '<td class="' + classes.join(' ') + '"' + colspan + '>';
          if (cell.groups && cell.groups.length) {
            cell.groups.forEach(function(g, gi){
              if (gi > 0) html += '<div class="tt-clash-sep"></div>';
              const first = g.items[0];
              const top = ttCellTopLabel(first);
              const bottom = ttCellBottomLabel(first, view);
              let main = '';
              if (view === 'teacher') {
                // combine class codes
                const codes = [];
                g.items.forEach(function(it){ const c = ttShortClass(it.class_name || getClassName(it.class_id)); if (codes.indexOf(c) < 0) codes.push(c); });
                main = codes.map(function(c){ return ttEscape(c); }).join('/<br>');
              } else if (view === 'room') {
                const codes = [];
                g.items.forEach(function(it){ const c = ttShortClass(it.class_name || getClassName(it.class_id)); if (codes.indexOf(c) < 0) codes.push(c); });
                main = codes.map(function(c){ return ttEscape(c); }).join('/<br>');
              } else {
                main = ttEscape(ttCellMainLabel(first, view));
              }
              const full = [first.subject_name||'', (view==='teacher' ? (g.items.map(function(it){return it.class_name||'';}).filter(Boolean).join(' / ')) : (first.teacher_name||'')), first.room_name||'', (first.day_of_week||'') + ' ' + (first.start_time||'') + '-' + (first.end_time||'')].filter(Boolean).join(' | ');
              html += '<div class="tt-lesson" title="' + ttEscape(full) + '">';
              html += '<div class="tt-top">' + ttEscape(top) + '</div>';
              html += '<div class="tt-main">' + main + '</div>';
              html += '<div class="tt-bottom">' + ttEscape(bottom) + '</div>';
              html += '</div>';
            });
          }
          html += '</td>';
        });
        html += '</tr>';
      });
      html += '</tbody></table>';

      if (model.clashes && model.clashes.length) {
        html += '<div class="tt-unplaced" style="border-color:#dc2626;color:#991b1b"><strong>Clashes:</strong> ';
        html += model.clashes.map(function(c){
          return ttEscape((c.day || '?') + ' ' + (c.period || '') + ' — ' + (c.labels || []).join(' ↔ '));
        }).join('; ');
        html += '</div>';
      }

      if (gridModel.unplaced && gridModel.unplaced.length) {
        // only show unplaced that belong to this owner
        const ownerUnplaced = gridModel.unplaced.filter(function(u){ return ttOwnerKey(u, view) === model.ownerKey; });
        if (ownerUnplaced.length) {
          html += '<div class="tt-unplaced"><strong>Unplaced lessons:</strong> ';
          html += ownerUnplaced.map(function(u){
            return ttEscape((u.subject_name||'Lesson') + ' (' + (u.day_of_week||'?') + ' ' + (u.start_time||'?') + '-' + (u.end_time||'?') + (u.reason? ', '+u.reason : '') + ')');
          }).join('; ');
          html += '</div>';
        }
      }

      html += '<div class="tt-footer"><span>Timetable generated: ' + ttEscape(generated) + '</span><span>' + ttEscape(settings.lmsName || 'LMS') + '</span></div>';
      html += '</section>';
      return html;
    }

    const body = gridModel.models.length
      ? gridModel.models.map(renderOwner).join('\n')
      : '<div style="padding:40px;font-family:Arial,sans-serif;color:#555">No timetable data found for the selected filters.</div>';

    return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
      + '<title>' + ttEscape(title) + '</title>'
      + '<style>'
      + '@page{size:A4 landscape;margin:10mm;}'
      + 'html,body{margin:0;padding:0;background:#fff;color:#000;font-family:Arial,Helvetica,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact;}'
      + '.tt-page{page-break-after:always;break-after:page;padding:6mm 4mm 2mm 4mm;box-sizing:border-box;}'
      + '.tt-page:last-child{page-break-after:auto;break-after:auto;}'
      + '.tt-school{font-size:11px;font-weight:700;text-align:left;margin:0 0 2px 0;min-height:14px;}'
      + '.tt-title{text-align:center;font-size:18px;font-weight:700;margin:2px 0 4px 0;letter-spacing:.2px;}'
      + '.tt-owner{text-align:center;font-size:48px;font-weight:700;line-height:1.05;margin:0 0 8px 0;text-transform:uppercase;}'
      + '.tt-grid{width:100%;border-collapse:collapse;table-layout:fixed;border:2px solid #000;}'
      + '.tt-grid th,.tt-grid td{border:1px solid #000;padding:0;vertical-align:middle;}'
      + '.tt-day-head{width:90px;min-width:90px;border-right:2px solid #000 !important;border-bottom:2px solid #000 !important;}'
      + '.tt-period-head{height:54px;text-align:center;vertical-align:middle;border-bottom:2px solid #000 !important;padding:2px 2px;}'
      + '.tt-ph-label{font-size:11px;font-weight:700;line-height:1.2;}'
      + '.tt-ph-time{font-size:10px;line-height:1.2;margin-top:2px;white-space:nowrap;}'
      + '.tt-day{width:90px;min-width:90px;text-align:center;font-size:44px;font-weight:400;border-right:2px solid #000 !important;padding:6px 0;}'
      + '.tt-cell{height:140px;vertical-align:middle;position:relative;padding:0;}'
      + '.tt-empty-cell{height:140px;}'
      + '.tt-break{width:34px;min-width:34px;max-width:34px;padding:0;background:#fff;}'
      + '.tt-break-head{width:34px;min-width:34px;max-width:34px;}'
      + '.tt-lesson{position:relative;height:140px;padding:6px 8px 6px 8px;box-sizing:border-box;}'
      + '.tt-top{position:absolute;top:6px;left:8px;right:8px;font-size:11px;font-weight:700;text-transform:uppercase;text-align:left;line-height:1.2;}'
      + '.tt-main{position:absolute;top:50%;left:6px;right:6px;transform:translateY(-50%);text-align:center;font-size:30px;line-height:1.1;font-weight:400;word-break:break-word;}'
      + '.tt-bottom{position:absolute;bottom:6px;right:8px;left:8px;font-size:10px;text-align:right;line-height:1.2;}'
      + '.tt-clash{outline:3px solid #dc2626;outline-offset:-3px;background:#fff;}'
      + '.tt-clash-sep{border-top:1px dashed #dc2626;margin:2px 6px;}'
      + '.tt-unplaced{margin-top:8px;font-size:10px;color:#333;border:1px solid #999;padding:4px 6px;}'
      + '.tt-footer{display:flex;justify-content:space-between;gap:12px;margin-top:8px;font-size:10px;color:#000;}'
      + '.tt-toolbar{position:sticky;top:0;background:#f8fafc;border-bottom:1px solid #dbe3ef;padding:10px 14px;display:flex;gap:8px;align-items:center;justify-content:space-between;font-family:Arial,sans-serif;z-index:5;}'
      + '.tt-toolbar .btn{border:1px solid #94a3b8;background:#fff;color:#0f172a;border-radius:8px;padding:8px 12px;font-size:13px;cursor:pointer;}'
      + '.tt-toolbar .btn.primary{background:#2563eb;color:#fff;border-color:#2563eb;}'
      + '@media print{.tt-toolbar{display:none !important}.tt-page{padding:0}}'
      + '@media (max-width:900px){.tt-owner{font-size:28px}.tt-day{font-size:28px}.tt-main{font-size:20px}.tt-cell,.tt-lesson,.tt-empty-cell{height:100px}}'
      + '</style></head><body>'
      + '<div class="tt-toolbar"><div><strong>Timetable Grid Preview</strong> <span style="color:#64748b;font-size:12px">Use Print / Save as PDF for the final timetable.</span></div><div style="display:flex;gap:8px"><button class="btn" onclick="window.close()">Close</button><button class="btn primary" onclick="window.print()">Print / Save PDF</button></div></div>'
      + body
      + '</body></html>';
  }

  function openTimetableGridPrint(gridModel, settings) {
    const html = ttRenderGridHtml(gridModel, settings);
    const w = window.open('', '_blank');
    if (!w) {
      toast('Popup blocked. Allow popups to print the timetable grid.', 'error');
      return;
    }
    w.document.open();
    w.document.write(html);
    w.document.close();
    w.focus();
    // auto print after render
    setTimeout(function(){ try { w.print(); } catch (_) {} }, 500);
  }

  function exportPdf(mode) {
    const exportMode = mode || 'grid_by_class';
    const rows = S.filtered.slice().sort(sortByDayThenTime);
    if (!rows.length) {
      toast('No timetable rows to export for current filters.', 'warning');
      return;
    }

    // Grid timetable (classic aSc-style) modes -> print window with real HTML table (colspan/rowspan)
    if (exportMode === 'grid_by_class' || exportMode === 'grid_by_teacher' || exportMode === 'grid_by_room') {
      const view = exportMode === 'grid_by_teacher' ? 'teacher' : (exportMode === 'grid_by_room' ? 'room' : 'class');
      const settings = ttGridSettings();
      const gridModel = buildTimetableGrid(rows, settings, view);
      if (!gridModel.models.length) {
        toast('No timetable groups found to render.', 'warning');
        return;
      }
      openTimetableGridPrint(gridModel, settings);
      return;
    }

    // Legacy list PDF modes (jsPDF)
    if (typeof jsPDF === 'undefined' && typeof window.jspdf !== 'undefined' && window.jspdf.jsPDF) {
      window.jsPDF = window.jspdf.jsPDF;
    }
    if (typeof jsPDF === 'undefined') {
      toast('PDF export requires jsPDF library.', 'error');
      return;
    }

    const doc = new jsPDF({ orientation: 'landscape' });

    const titleMap = {
      combined: 'Admin Timetable Report - Combined',
      by_class: 'Admin Timetable Report - By Classes',
      by_teacher: 'Admin Timetable Report - By Teachers'
    };

    const head = [['Class', 'Teacher', 'Subject', 'Day', 'Start', 'End', 'Period', 'Room']];

    function rowToPdfRow(r) {
      return [
        r.class_name || getClassName(r.class_id),
        r.teacher_name || '-',
        r.subject_name && typeof r.subject_name.toUpperCase === 'function' ? r.subject_name.toUpperCase() : '-',
        r.day_of_week && typeof r.day_of_week.toUpperCase === 'function' ? r.day_of_week.toUpperCase() : '-',
        r.start_time || '-',
        r.end_time || '-',
        r.period_label || '-',
        r.room_name || '-',
      ];
    }

    function drawHeader() {
      doc.setFontSize(15);
      doc.text(titleMap[exportMode] || 'Admin Timetable Report', 14, 14);
      doc.setFontSize(10);
      doc.text('Generated: ' + new Date().toLocaleString(), 14, 21);
    }

    function drawRowsTable(startY, sectionRows) {
      const body = sectionRows.map(rowToPdfRow);
      if (typeof doc.autoTable === 'function') {
        doc.autoTable({
          head: head,
          body: body,
          startY: startY,
          styles: { fontSize: 9 },
          headStyles: { fillColor: [37, 99, 235] },
          margin: { left: 14, right: 14 },
        });
        return (doc.lastAutoTable && doc.lastAutoTable.finalY) ? (doc.lastAutoTable.finalY + 8) : (startY + 8);
      }

      let y = startY;
      doc.setFont('courier', 'normal');
      body.forEach(function (r) {
        doc.text(r.join(' | '), 14, y);
        y += 6;
      });
      return y;
    }

    drawHeader();

    if (exportMode === 'combined') {
      drawRowsTable(26, rows);
    } else {
      const groupByTeacher = exportMode === 'by_teacher';
      const groups = new Map();

      rows.forEach(function (r) {
        const groupKey = groupByTeacher
          ? String(r.teacher_id != null ? r.teacher_id : 'unassigned')
          : String(r.class_id != null ? r.class_id : 'unassigned');

        if (!groups.has(groupKey)) groups.set(groupKey, []);
        groups.get(groupKey).push(r);
      });

      let firstSection = true;
      groups.forEach(function (sectionRows) {
        const first = sectionRows[0] || {};
        const sectionTitle = groupByTeacher
          ? ('Teacher: ' + (first.teacher_name || 'Unassigned'))
          : ('Class: ' + (first.class_name || getClassName(first.class_id)));

        if (!firstSection) {
          doc.addPage();
          drawHeader();
        }
        firstSection = false;

        doc.setFontSize(12);
        doc.text(sectionTitle, 14, 30);
        drawRowsTable(34, sectionRows.slice().sort(sortByDayThenTime));
      });
    }

    const modeToken = exportMode === 'by_class' ? 'by_class' : (exportMode === 'by_teacher' ? 'by_teacher' : 'combined');
    doc.save('admin_timetable_' + modeToken + '_' + new Date().toISOString().slice(0, 10) + '.pdf');
  }

  function toArray(res) {
    if (!res) return [];
    if (Array.isArray(res)) return res;
    if (Array.isArray(res.data)) return res.data;
    if (res.data && Array.isArray(res.data.data)) return res.data.data;
    if (Array.isArray(res.class_subjects)) return res.class_subjects;
    if (res.data && Array.isArray(res.data.class_subjects)) return res.data.class_subjects;
    if (res.data && Array.isArray(res.data.items)) return res.data.items;
    if (Array.isArray(res.items)) return res.items;
    return [];
  }

  document.addEventListener('page:loaded', function (e) {
    if (e && e.detail && e.detail.page === 'timetable') init();
  });
})();
