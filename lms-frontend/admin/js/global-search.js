(function () {
  'use strict';

  var input = document.getElementById('globalSearch');
  var box = document.getElementById('globalSearchBox');
  var results = document.getElementById('globalSearchResults');
  if (!input || !box || !results) return;

  var PENDING_KEY = 'adminGlobalSearch.pending';

  var PAGE_ALIASES = {
    'overview': ['dashboard', 'home', 'main'],
    'students': ['student', 'learner', 'pupil'],
    'teachers': ['teacher', 'staff', 'instructor'],
    'users': ['user', 'account', 'accounts'],
    'parents': ['parent', 'guardian'],
    'subjects': ['subject', 'course subject'],
    'classes': ['class', 'classroom'],
    'programs': ['program', 'programme', 'department'],
    'attendance': ['attendance', 'present', 'absent'],
    'timetable': ['timetable', 'schedule', 'time table'],
    'course-materials': ['materials', 'course materials', 'files', 'resources'],
    'calendar': ['calendar', 'school calendar'],
    'assessments': ['assessment', 'exam', 'test'],
    'academic-years': ['academic year', 'year', 'session'],
    'grade-level': ['grade level', 'level'],
    'semesters': ['semester', 'term'],
    'quizzes': ['quiz', 'quizzes'],
    'grades': ['grades', 'grade review', 'results'],
    'management-grades': ['grade scale', 'grade scales', 'management grades', 'grading', 'category', 'interpretation', 'remark'],
    'reports': ['report', 'reports'],
    'messages': ['message', 'messages', 'inbox'],
    'announcements': ['announcement', 'announcements', 'notice'],
    'events': ['event', 'events'],
    'notifications': ['notification', 'notifications', 'alerts'],
    'system-settings': ['settings', 'system settings', 'configuration'],
    'institution-settings': ['institution settings', 'school settings', 'branding', 'school identity', 'motto', 'vision', 'mission'],
    'myprofile': ['profile', 'my profile', 'account'],
    'promote-students': ['promote', 'promotion', 'promote students']
  };

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function norm(value) {
    return String(value == null ? '' : value).toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function contains(haystack, needle) {
    return norm(haystack).indexOf(needle) !== -1;
  }

  function scoreText(text, q) {
    var t = norm(text);
    if (!t) return 0;
    if (t === q) return 100;
    if (t.indexOf(q) === 0) return 80;
    if (t.indexOf(q) !== -1) return 60;
    return 0;
  }

  function bestScore(fields, q) {
    var best = 0;
    for (var i = 0; i < fields.length; i++) {
      var s = scoreText(fields[i], q);
      if (s > best) best = s;
    }
    return best;
  }

  function getArrayPayload(res) {
    if (!res) return [];
    if (Array.isArray(res)) return res;
    if (Array.isArray(res.data)) return res.data;
    if (res.data && typeof res.data === 'object' && !Array.isArray(res.data)) {
      if (Array.isArray(res.data.data)) return res.data.data;
      if (Array.isArray(res.data.items)) return res.data.items;
      if (Array.isArray(res.data.results)) return res.data.results;
      if (Array.isArray(res.data.rows)) return res.data.rows;
      var knownKeys = ['teachers','students','users','parents','classes','programs','subjects','categories','announcements','events','semesters','grade_levels','academic_years','records'];
      for (var i = 0; i < knownKeys.length; i++) {
        if (Array.isArray(res.data[knownKeys[i]])) return res.data[knownKeys[i]];
      }
      for (var k in res.data) {
        if (Object.prototype.hasOwnProperty.call(res.data, k) && Array.isArray(res.data[k])) return res.data[k];
      }
    }
    if (Array.isArray(res.items)) return res.items;
    if (Array.isArray(res.results)) return res.results;
    if (Array.isArray(res.rows)) return res.rows;
    return [];
  }

  function getObjectPayload(res) {
    if (!res) return {};
    if (res.data && typeof res.data === 'object' && !Array.isArray(res.data)) {
      if (res.data.data && typeof res.data.data === 'object' && !Array.isArray(res.data.data)) return res.data.data;
      return res.data;
    }
    return (typeof res === 'object' && !Array.isArray(res)) ? res : {};
  }

  function buildPageIndex() {
    var items = [];
    var seen = {};
    var nodes = document.querySelectorAll('.nav-item[data-page], .dropdown-item[data-page]');
    nodes.forEach(function (node) {
      var page = String(node.getAttribute('data-page') || '').trim();
      if (!page || seen[page]) return;
      seen[page] = true;
      var labelEl = node.querySelector('span');
      var label = String((labelEl ? labelEl.textContent : node.textContent) || '').replace(/\s+/g, ' ').trim() || page;
      var iconEl = node.querySelector('i');
      var icon = (iconEl && iconEl.className) ? iconEl.className : 'fas fa-file';
      items.push({
        kind: 'page',
        group: 'Pages',
        page: page,
        label: label,
        meta: 'Page',
        icon: icon,
        keywords: [label.toLowerCase(), page.toLowerCase()].concat(PAGE_ALIASES[page] || [])
      });
    });
    if (!seen['overview']) {
      items.unshift({ kind: 'page', group: 'Pages', page: 'overview', label: 'Dashboard Overview', meta: 'Page', icon: 'fas fa-tachometer-alt', keywords: ['dashboard', 'overview', 'home'] });
    }
    return items;
  }

  var pageIndex = buildPageIndex();

  function searchPages(q) {
    var query = norm(q);
    if (!query) return [];
    return pageIndex
      .map(function (item) {
        var s = bestScore([item.label].concat(item.keywords || []), query);
        return { item: item, s: s };
      })
      .filter(function (x) { return x.s > 0; })
      .sort(function (a, b) { return b.s - a.s || a.item.label.localeCompare(b.item.label); })
      .slice(0, 6)
      .map(function (x) { return x.item; });
  }

  function makeRecord(group, page, label, meta, icon, query, extra) {
    return Object.assign({
      kind: 'record',
      group: group,
      page: page,
      label: label || 'Untitled',
      meta: meta || group,
      icon: icon || 'fas fa-search',
      query: query || ''
    }, extra || {});
  }

  async function safeGet(url, params) {
    var api = (typeof API !== 'undefined' && API) ? API : (window.API || null);
    if (!api || typeof api.get !== 'function') {
      console.warn('[global-search] API client not available');
      return null;
    }
    return api.get(url, params || null);
  }

  function apiUrl(key, fallback) {
    var endpoints = (typeof API_ENDPOINTS !== 'undefined' && API_ENDPOINTS) ? API_ENDPOINTS : (window.API_ENDPOINTS || null);
    return (endpoints && endpoints[key]) || fallback;
  }

  async function searchStudents(q) {
    var res = await safeGet(apiUrl('STUDENTS', '/api/students'), { search: q, limit: 20, page: 1 });
    return getArrayPayload(res)
      .filter(function (s) {
        return contains(s.full_name || ((s.first_name || '') + ' ' + (s.last_name || '')), q) || contains(s.email, q) || contains(s.username, q) || contains(s.student_id_number, q);
      })
      .slice(0, 5)
      .map(function (s) {
        var name = s.full_name || [s.first_name, s.last_name].filter(Boolean).join(' ') || s.username || s.email || 'Student';
        var detail = [s.student_id_number, s.email || s.username].filter(Boolean).join(' • ');
        return makeRecord('Students', 'students', name, detail || 'Student', 'fas fa-user-graduate', s.student_id_number || s.email || s.username || name, { id: s.student_id || s.id });
      });
  }

  async function searchTeachers(q) {
    var res = await safeGet(apiUrl('TEACHERS', '/api/teachers'), { search: q, limit: 20, page: 1 });
    return getArrayPayload(res)
      .filter(function (t) {
        var name = t.full_name || ((t.first_name || '') + ' ' + (t.last_name || ''));
        return contains(name, q) || contains(t.email, q) || contains(t.employee_id, q) || contains(t.username, q);
      })
      .slice(0, 5)
      .map(function (t) {
        var name = t.full_name || [t.first_name, t.last_name].filter(Boolean).join(' ') || t.username || t.email || 'Teacher';
        var detail = [t.employee_id, t.email].filter(Boolean).join(' • ');
        return makeRecord('Teachers', 'teachers', name, detail || 'Teacher', 'fas fa-chalkboard-teacher', t.employee_id || t.email || name, { id: t.teacher_id || t.id });
      });
  }

  async function searchUsers(q) {
    var url = apiUrl('USERS', '/api/users');
    var params = { search: q, limit: 100, page: 1 };
    var res = await safeGet(url, params);
    var payload = getArrayPayload(res);
    console.log('[global-search] users provider payloadCount=' + payload.length + ' query=' + q, {
      url: url,
      params: params,
      responseType: typeof res,
      keys: res && typeof res === 'object' ? Object.keys(res) : null,
      dataIsArray: Array.isArray(res && res.data),
      dataLength: Array.isArray(res && res.data) ? res.data.length : null,
      sample: payload.slice(0, 2)
    });
    return payload
      .filter(function (u) {
        var name = ((u.first_name || '') + ' ' + (u.last_name || '')).trim() || u.name || '';
        return contains(name, q) || contains(u.email, q) || contains(u.username, q);
      })
      .slice(0, 5)
      .map(function (u) {
        var name = ((u.first_name || '') + ' ' + (u.last_name || '')).trim() || u.name || u.username || u.email || 'User';
        var detail = [u.username, u.email].filter(Boolean).join(' • ');
        return makeRecord('Users', 'users', name, detail || 'User', 'fas fa-users', u.email || u.username || name, { id: u.user_id || u.id });
      });
  }

  async function searchParents(q) {
    var res = await safeGet(apiUrl('PARENTS', '/api/parents'), { search: q, limit: 100 });
    return getArrayPayload(res)
      .filter(function (p) {
        var name = p.full_name || ((p.first_name || '') + ' ' + (p.last_name || ''));
        return contains(name, q) || contains(p.email, q) || contains(p.username, q) || contains(p.phone_number || p.phone, q);
      })
      .slice(0, 5)
      .map(function (p) {
        var name = p.full_name || [p.first_name, p.last_name].filter(Boolean).join(' ') || p.username || p.email || 'Parent';
        var detail = [p.phone_number || p.phone, p.email || p.username].filter(Boolean).join(' • ');
        return makeRecord('Parents', 'parents', name, detail || 'Parent', 'fas fa-user-friends', p.email || p.username || p.phone_number || name, { id: p.parent_id || p.id });
      });
  }

  async function searchSubjects(q) {
    var res = await safeGet(apiUrl('SUBJECTS', '/api/subjects'), { search: q, limit: 100 });
    return getArrayPayload(res)
      .filter(function (s) { return contains(s.subject_name || s.name, q) || contains(s.subject_code || s.code, q); })
      .slice(0, 5)
      .map(function (s) {
        var name = s.subject_name || s.name || 'Subject';
        var detail = [s.subject_code || s.code].filter(Boolean).join(' • ');
        return makeRecord('Subjects', 'subjects', name, detail || 'Subject', 'fas fa-book', s.subject_code || s.subject_name || name, { id: s.subject_id || s.id });
      });
  }

  async function searchClasses(q) {
    var res = await safeGet(apiUrl('CLASSES', '/api/classes'), { search: q, limit: 100 });
    return getArrayPayload(res)
      .filter(function (c) { return contains(c.class_name || c.name, q) || contains(c.class_code || c.code, q); })
      .slice(0, 5)
      .map(function (c) {
        var name = c.class_name || c.name || 'Class';
        var detail = [c.class_code || c.code, c.program_name].filter(Boolean).join(' • ');
        return makeRecord('Classes & Programs', 'classes', name, detail || 'Class', 'fas fa-sitemap', c.class_code || c.class_name || name, { id: c.class_id || c.id });
      });
  }

  async function searchPrograms(q) {
    var res = await safeGet(apiUrl('PROGRAMS', '/api/programs'), { search: q, limit: 100 });
    return getArrayPayload(res)
      .filter(function (p) { return contains(p.program_name || p.name, q) || contains(p.program_code || p.code, q); })
      .slice(0, 5)
      .map(function (p) {
        var name = p.program_name || p.name || 'Program';
        var detail = [p.program_code || p.code].filter(Boolean).join(' • ');
        return makeRecord('Programs', 'programs', name, detail || 'Program', 'fas fa-graduation-cap', p.program_code || p.program_name || name, { id: p.program_id || p.id });
      });
  }

  async function searchAssessmentCategories(q) {
    var res = await safeGet(apiUrl('ASSESSMENT_CATEGORIES', '/api/assessment-categories'), { search: q, limit: 100 });
    return getArrayPayload(res)
      .filter(function (c) { return contains(c.category_name || c.name, q) || contains(c.description, q); })
      .slice(0, 5)
      .map(function (c) {
        var name = c.category_name || c.name || 'Assessment Category';
        var weight = (c.weight != null && c.weight !== '') ? ('Weight: ' + c.weight) : '';
        var detail = [weight, c.description].filter(Boolean).join(' • ');
        return makeRecord('Assessment Categories & Weights', 'assessments', name, detail || 'Assessment Category', 'fas fa-clipboard-list', name, { id: c.category_id || c.id });
      });
  }

  async function searchAcademicYears(q) {
    var res = await safeGet(apiUrl('ACADEMIC_YEARS', '/api/academic-years'), { search: q, limit: 100 });
    return getArrayPayload(res)
      .filter(function (y) { return contains(y.year_name || y.name || y.academic_year, q); })
      .slice(0, 5)
      .map(function (y) {
        var name = y.year_name || y.name || y.academic_year || 'Academic Year';
        return makeRecord('Academic Years', 'academic-years', name, 'Academic Year', 'fas fa-clipboard-list', name, { id: y.id || y.academic_year_id });
      });
  }

  async function searchGradeLevels(q) {
    var res = await safeGet('/api/grade-levels', { search: q, limit: 100 });
    return getArrayPayload(res)
      .filter(function (g) { return contains(g.grade_level_name || g.name, q) || contains(g.grade_level_code || g.code, q); })
      .slice(0, 5)
      .map(function (g) {
        var name = g.grade_level_name || g.name || 'Grade Level';
        var detail = [g.grade_level_code || g.code].filter(Boolean).join(' • ');
        return makeRecord('Grade Levels', 'grade-level', name, detail || 'Grade Level', 'fas fa-layer-group', g.grade_level_code || g.grade_level_name || name, { id: g.id });
      });
  }

  async function searchSemesters(q) {
    var res = await safeGet(apiUrl('SEMESTERS', '/api/semesters'), { search: q, limit: 100 });
    return getArrayPayload(res)
      .filter(function (s) { return contains(s.semester_name || s.name, q) || contains(s.academic_year_name || s.year_name, q); })
      .slice(0, 5)
      .map(function (s) {
        var name = s.semester_name || s.name || 'Semester';
        var detail = [s.academic_year_name || s.year_name].filter(Boolean).join(' • ');
        return makeRecord('Semesters', 'semesters', name, detail || 'Semester', 'fas fa-clipboard-list', name, { id: s.id || s.semester_id });
      });
  }

  async function searchGradeManagement(q) {
    var endpoint = apiUrl('GRADE_CATEGORIES', '/api/grade-categories');
    var res = await safeGet(endpoint, { search: q, limit: 100 });
    return getArrayPayload(res)
      .filter(function (c) {
        return contains(c.category_name || c.name, q) || contains(c.interpretation, q) || contains(c.remark || c.remarks, q);
      })
      .slice(0, 5)
      .map(function (c) {
        var name = c.category_name || c.name || 'Grade Category';
        var detail = [c.interpretation, c.remark || c.remarks].filter(Boolean).join(' • ');
        return makeRecord('Grade Management', 'management-grades', name, detail || 'Grade Management', 'fas fa-chart-line', name, { id: c.id || c.category_id });
      });
  }

  async function searchAnnouncements(q) {
    var res = await safeGet(apiUrl('ANNOUNCEMENTS', '/api/announcements'), { search: q, limit: 100 });
    return getArrayPayload(res)
      .filter(function (a) { return contains(a.title, q) || contains(a.content || a.body || a.message, q); })
      .slice(0, 5)
      .map(function (a) {
        var name = a.title || 'Announcement';
        var content = String(a.content || a.body || a.message || '').replace(/\s+/g, ' ').trim();
        var detail = content ? content.slice(0, 70) : 'Announcement';
        return makeRecord('Announcements', 'announcements', name, detail, 'fas fa-bullhorn', a.title || name, { id: a.id || a.announcement_id });
      });
  }

  async function searchEvents(q) {
    var res = await safeGet(apiUrl('EVENTS', '/api/events'), { search: q, limit: 100 });
    return getArrayPayload(res)
      .filter(function (e) { return contains(e.title || e.event_name || e.name, q) || contains(e.description || e.details, q); })
      .slice(0, 5)
      .map(function (e) {
        var name = e.title || e.event_name || e.name || 'Event';
        var desc = String(e.description || e.details || '').replace(/\s+/g, ' ').trim();
        return makeRecord('Events', 'events', name, desc ? desc.slice(0, 70) : 'Event', 'fas fa-calendar-day', name, { id: e.id || e.event_id });
      });
  }

  function getInstitutionId() {
    var currentUser = (typeof Auth !== 'undefined' && Auth && typeof Auth.getUser === 'function')
      ? Auth.getUser()
      : null;
    if (currentUser) {
      return currentUser.institution_id
        || localStorage.getItem('superadmin.institutions.selectedInstitutionId')
        || '';
    }

    try {
      var u = JSON.parse(localStorage.getItem('lms_user_data') || 'null') || {};
      if (u.institution_id) return u.institution_id;
    } catch (_) {}
    try {
      var auth = JSON.parse(localStorage.getItem('auth') || 'null') || {};
      var u2 = auth.user || {};
      if (u2.institution_id) return u2.institution_id;
    } catch (_) {}
    return localStorage.getItem('superadmin.institutions.selectedInstitutionId') || localStorage.getItem('institution_id') || '';
  }

  async function searchInstitutionSettings(q) {
    var id = getInstitutionId();
    if (!id) return [];
    var res = await safeGet('/api/institutions/' + encodeURIComponent(id) + '/settings');
    var s = getObjectPayload(res);
    var candidates = [
      { label: 'School Name', value: s.school_name, icon: 'fas fa-school' },
      { label: 'Motto', value: s.motto, icon: 'fas fa-quote-left' },
      { label: 'Vision', value: s.vision, icon: 'fas fa-eye' },
      { label: 'Mission', value: s.mission, icon: 'fas fa-bullseye' }
    ];
    return candidates
      .filter(function (c) { return contains(c.value, q); })
      .slice(0, 4)
      .map(function (c) {
        var val = String(c.value || '').replace(/\s+/g, ' ').trim();
        return makeRecord('Institution Settings', 'institution-settings', c.label + ': ' + (val.slice(0, 60) || ''), val.slice(0, 80) || 'Institution Settings', c.icon, String(c.value || ''), { field: c.label });
      });
  }

  var PROVIDERS = [
    searchStudents,
    searchTeachers,
    searchUsers,
    searchParents,
    searchSubjects,
    searchClasses,
    searchPrograms,
    searchAssessmentCategories,
    searchAcademicYears,
    searchGradeLevels,
    searchSemesters,
    searchGradeManagement,
    searchAnnouncements,
    searchEvents,
    searchInstitutionSettings
  ];

  var activeIndex = -1;
  var flatMatches = [];
  var searchTimer = null;
  var searchSeq = 0;

  function groupOrder() {
    return ['Pages', 'Students', 'Teachers', 'Users', 'Parents', 'Subjects', 'Classes & Programs', 'Programs', 'Assessment Categories & Weights', 'Academic Years', 'Grade Levels', 'Semesters', 'Grade Management', 'Announcements', 'Events', 'Institution Settings'];
  }

  function render(groups, opts) {
    var order = groupOrder();
    flatMatches = [];
    var html = '';
    var idx = 0;
    var showRecordsLoading = opts && opts.recordsLoading;
    var noRecords = opts && opts.noRecords;
    var hadRecordError = opts && opts.hadRecordError;

    order.forEach(function (groupName) {
      var items = groups[groupName] || [];
      if (!items.length) return;
      html += '<div class="global-search-group">' + escapeHtml(groupName) + '</div>';
      items.forEach(function (item) {
        item._flatIndex = idx;
        flatMatches.push(item);
        html += '' +
          '<div class="global-search-item' + (idx === 0 ? ' active' : '') + '" role="option" data-index="' + idx + '">' +
            '<i class="' + escapeHtml(item.icon || 'fas fa-search') + '" aria-hidden="true"></i>' +
            '<span class="global-search-text">' +
              '<span class="global-search-label">' + escapeHtml(item.label) + '</span>' +
              '<span class="global-search-sub">' + escapeHtml(item.meta || '') + '</span>' +
            '</span>' +
          '</div>';
        idx++;
      });
    });

    if (showRecordsLoading) {
      html += '<div class="global-search-group">Records</div>';
      html += '<div class="global-search-empty">Searching records...</div>';
    } else if (noRecords) {
      html += '<div class="global-search-group">Records</div>';
      html += '<div class="global-search-empty">' + (hadRecordError ? 'No record results (some record searches failed).' : 'No matching records') + '</div>';
    }

    if (!html) {
      results.innerHTML = '<div class="global-search-empty">No matching results</div>';
      results.classList.add('show');
      activeIndex = -1;
      return;
    }

    activeIndex = flatMatches.length ? 0 : -1;
    results.innerHTML = html;
    results.classList.add('show');
  }

  function close() {
    results.classList.remove('show');
    results.innerHTML = '';
    flatMatches = [];
    activeIndex = -1;
  }

  function setPending(item) {
    try {
      sessionStorage.setItem(PENDING_KEY, JSON.stringify({
        page: item.page,
        kind: item.kind,
        query: item.query || item.label || '',
        label: item.label || '',
        id: item.id || null,
        ts: Date.now()
      }));
    } catch (_) {}
  }

  function navigateTo(item) {
    if (!item || !item.page) return;
    setPending(item);
    close();
    input.value = '';
    var page = item.page;
    var current = window.location.hash.replace('#', '');
    if (current === page) {
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } else {
      window.location.hash = '#' + page;
    }
  }

  function setActive(idx) {
    if (!flatMatches.length) return;
    activeIndex = Math.max(0, Math.min(idx, flatMatches.length - 1));
    var nodes = results.querySelectorAll('.global-search-item[data-index]');
    nodes.forEach(function (n) {
      n.classList.toggle('active', Number(n.getAttribute('data-index')) === activeIndex);
    });
    var active = results.querySelector('.global-search-item.active');
    if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest' });
  }

  async function runSearch(query) {
    var q = norm(query);
    console.log('[global-search] runSearch', { query: query, normalized: q, seq: searchSeq + 1 });
    if (!q) { close(); return; }
    var seq = ++searchSeq;

    var groups = {};
    var pageMatches = searchPages(q);
    if (pageMatches.length) groups.Pages = pageMatches;
    render(groups, { recordsLoading: q.length >= 1 }); // show pages immediately

    if (q.length < 1) return;

    var settled = await Promise.allSettled(PROVIDERS.map(function (fn) { return fn(q); }));
    if (seq !== searchSeq) return; // stale

    var hadRecordError = false;
    settled.forEach(function (r, i) {
      var providerName = (PROVIDERS[i] && PROVIDERS[i].name) || ('provider_' + i);
      if (r.status !== 'fulfilled') {
        hadRecordError = true;
        console.warn('[global-search] provider failed:', providerName, r.reason);
        return;
      }
      console.log('[global-search] provider ok:', providerName, 'matches=', Array.isArray(r.value) ? r.value.length : 'non-array');
      if (!Array.isArray(r.value)) return;
      r.value.forEach(function (item) {
        if (!item || !item.group) return;
        if (!groups[item.group]) groups[item.group] = [];
        var exists = groups[item.group].some(function (x) { return x.page === item.page && x.label === item.label && x.meta === item.meta; });
        if (!exists) groups[item.group].push(item);
      });
    });

    var hasRecords = Object.keys(groups).some(function (k) { return k !== 'Pages' && groups[k] && groups[k].length; });
    console.log('[global-search] result', { query: q, hasRecords: hasRecords, hadRecordError: hadRecordError, groups: Object.keys(groups).reduce(function (acc, k) { acc[k] = (groups[k] || []).length; return acc; }, {}) });
    if (!hasRecords) {
      groups['Records'] = [];
      // show a hint row via special handling
      render(groups, { recordsLoading: false, noRecords: true, hadRecordError: hadRecordError });
      return;
    }

    render(groups, { recordsLoading: false });
  }

  function scheduleSearch() {
    clearTimeout(searchTimer);
    var q = input.value;
    if (!String(q || '').trim()) { close(); return; }
    searchTimer = setTimeout(function () { runSearch(q); }, 280);
  }

  input.addEventListener('input', scheduleSearch);

  input.addEventListener('keydown', function (e) {
    if (!results.classList.contains('show')) {
      if (e.key === 'ArrowDown' && String(input.value || '').trim()) {
        scheduleSearch();
        e.preventDefault();
      }
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(activeIndex + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(activeIndex - 1); }
    else if (e.key === 'Enter') {
      if (activeIndex >= 0 && flatMatches[activeIndex]) {
        e.preventDefault();
        navigateTo(flatMatches[activeIndex]);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  });

  results.addEventListener('mousedown', function (e) {
    var el = e.target.closest('.global-search-item[data-index]');
    if (!el) return;
    e.preventDefault();
    var idx = Number(el.getAttribute('data-index'));
    if (idx >= 0 && flatMatches[idx]) navigateTo(flatMatches[idx]);
  });

  document.addEventListener('click', function (e) {
    if (!box.contains(e.target)) close();
  });

  input.addEventListener('focus', function () {
    if (String(input.value || '').trim()) scheduleSearch();
  });

  function applyPendingForPage(page) {
    var raw;
    try { raw = sessionStorage.getItem(PENDING_KEY); } catch (_) { raw = null; }
    if (!raw) return;
    var pending;
    try { pending = JSON.parse(raw); } catch (_) { pending = null; }
    if (!pending || !pending.page || pending.page !== page) return;
    // Consume only once.
    try { sessionStorage.removeItem(PENDING_KEY); } catch (_) {}

    var q = String(pending.query || pending.label || '').trim();
    if (!q) return;

    var map = {
      'students': ['studentSearch'],
      'teachers': ['teacherSearch'],
      'users': ['usersSearchInput', 'userSearch'],
      'parents': ['parentSearch'],
      'subjects': ['subjectSearch'],
      'classes': ['classSearch'],
      'programs': ['programSearch'],
      'announcements': ['announcementSearch', 'announcementSearchInput'],
      'events': ['eventSearch', 'eventsSearch'],
      'academic-years': ['academicYearSearch'],
      'semesters': ['semesterSearch'],
      'grade-level': ['gradeLevelSearch'],
      'quizzes': ['quizSearch'],
      'messages': ['messageSearch'],
      'reports': ['reportSearch']
    };

    var ids = map[page] || [];
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      if (!el) continue;
      el.value = q;
      try { el.dispatchEvent(new Event('input', { bubbles: true })); } catch (_) {}
      try { el.dispatchEvent(new Event('change', { bubbles: true })); } catch (_) {}
      try { el.focus(); } catch (_) {}
      return;
    }
  }

  document.addEventListener('page:loaded', function (e) {
    var page = e && e.detail && e.detail.page;
    if (page) applyPendingForPage(page);
  });
})();
