/* ============================================
   Parent Grades Page
   SPA fragment: parent/page/grades.html
============================================ */
(function () {
  'use strict';

  const state = {
    children: [],
    academicYears: [],
    semesters: [],
    selectedChildId: '',
    selectedYearId: '',
    selectedSemesterId: '',
    transcript: null,
    report: null,
    requestId: 0,
  };
  let trendChart = null;

  const byId = (id) => document.getElementById(id);

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[char]));
  }

  function unwrap(response) {
    return response?.data ?? response ?? null;
  }

  function normalizeList(response, keys) {
    let data = unwrap(response);
    if (Array.isArray(data)) return data;
    if (!data || typeof data !== 'object') return [];
    for (const key of keys) {
      if (Array.isArray(data[key])) return data[key];
    }
    if (Array.isArray(data.data)) return data.data;
    return [];
  }

  function getId(row, keys) {
    for (const key of keys) {
      if (row?.[key] != null && row[key] !== '') return String(row[key]);
    }
    return '';
  }

  function setStatus(message, isError) {
    const status = byId('pgStatus');
    if (status) {
      status.textContent = message;
      status.style.color = isError ? '#b91c1c' : '';
    }
  }

  function selectedChild() {
    return state.children.find((child) =>
      getId(child, ['student_id', 'id']) === state.selectedChildId
    ) || null;
  }

  function yearName(row) {
    return String(row?.year_name || row?.academic_year || row?.name || row?.title || 'Academic year');
  }

  function semesterName(row) {
    return String(row?.semester_name || row?.semester || row?.name || row?.title || 'Semester');
  }

  function normalizeAcademicYear(response) {
    const data = unwrap(response);
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      return data.academic_year || data.current_academic_year || data;
    }
    return null;
  }

  function normalizeSemester(response) {
    const data = unwrap(response);
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      return data.semester || data.current_semester || data;
    }
    return null;
  }

  function populateChildren() {
    const select = byId('pgChild');
    if (!select) return;
    if (!state.children.length) {
      select.innerHTML = '<option value="">No linked children</option>';
      select.disabled = true;
      return;
    }
    select.disabled = false;
    select.innerHTML = state.children.map((child) => {
      const id = getId(child, ['student_id', 'id']);
      const label = child.full_name
        || [child.first_name, child.last_name].filter(Boolean).join(' ')
        || child.student_name
        || `Student ${id}`;
      return `<option value="${esc(id)}">${esc(label)}</option>`;
    }).join('');
    select.value = state.selectedChildId;
  }

  function filteredSemesters() {
    return state.semesters.filter((semester) => {
      const yearId = getId(semester, ['academic_year_id', 'academicYearId']);
      return !state.selectedYearId || !yearId || yearId === state.selectedYearId;
    });
  }

  function populateTerms() {
    const yearSelect = byId('pgYear');
    const semesterSelect = byId('pgSemester');
    if (yearSelect) {
      const rows = state.academicYears.slice();
      yearSelect.innerHTML = rows.length
        ? rows.map((row) => {
          const id = getId(row, ['academic_year_id', 'id']);
          return `<option value="${esc(id)}">${esc(yearName(row))}</option>`;
        }).join('')
        : '<option value="">No academic years</option>';
      yearSelect.disabled = !rows.length;
      if (state.selectedYearId) yearSelect.value = state.selectedYearId;
    }

    const terms = filteredSemesters();
    if (semesterSelect) {
      semesterSelect.innerHTML = terms.length
        ? terms.map((row) => {
          const id = getId(row, ['semester_id', 'id']);
          return `<option value="${esc(id)}">${esc(semesterName(row))}</option>`;
        }).join('')
        : '<option value="">No semesters available</option>';
      semesterSelect.disabled = !terms.length;
      if (state.selectedSemesterId && terms.some((row) =>
        getId(row, ['semester_id', 'id']) === state.selectedSemesterId
      )) {
        semesterSelect.value = state.selectedSemesterId;
      } else {
        state.selectedSemesterId = terms.length
          ? getId(terms[0], ['semester_id', 'id'])
          : '';
        if (state.selectedSemesterId) semesterSelect.value = state.selectedSemesterId;
      }
    }
  }

  async function loadBootstrap() {
    const requestId = ++state.requestId;
    setStatus('Loading linked children and grade history...');
    const [dashboardRes, yearsRes, currentYearRes, semestersRes, currentSemesterRes] = await Promise.all([
      DashboardAPI.getParentStats(),
      API.get(API_ENDPOINTS.ACADEMIC_YEARS),
      API.get(API_ENDPOINTS.ACADEMIC_YEAR_CURRENT),
      API.get(API_ENDPOINTS.SEMESTERS),
      API.get(API_ENDPOINTS.SEMESTER_CURRENT),
    ]);
    if (requestId !== state.requestId) return;

    const dashboard = unwrap(dashboardRes) || {};
    state.children = Array.isArray(dashboard.children_data) ? dashboard.children_data : [];
    state.academicYears = normalizeList(yearsRes, ['academic_years', 'items']);
    state.semesters = normalizeList(semestersRes, ['semesters', 'items']);

    if (!state.children.length) {
      populateChildren();
      setStatus('No children are linked to your parent account. Contact your school administrator if this is unexpected.', true);
      resetResults('No linked children available.');
      return;
    }

    const savedChildId = sessionStorage.getItem('parent:selectedChildId');
    state.selectedChildId = state.children.some((child) =>
      getId(child, ['student_id', 'id']) === savedChildId
    ) ? savedChildId : getId(state.children[0], ['student_id', 'id']);
    populateChildren();

    const currentYear = normalizeAcademicYear(currentYearRes);
    const currentSemester = normalizeSemester(currentSemesterRes);
    state.selectedYearId = getId(currentYear, ['academic_year_id', 'id'])
      || getId(state.academicYears[0], ['academic_year_id', 'id']);
    state.selectedSemesterId = getId(currentSemester, ['semester_id', 'id']);
    populateTerms();
    await loadGrades();
  }

  async function loadGrades() {
    const child = selectedChild();
    const requestId = ++state.requestId;
    if (!child) {
      resetResults('Select a linked child to view grades.');
      return;
    }

    state.selectedChildId = getId(child, ['student_id', 'id']);
    sessionStorage.setItem('parent:selectedChildId', state.selectedChildId);
    setStatus(`Loading grades for ${child.full_name || child.student_name || 'selected child'}...`);
    renderLoading();

    const studentId = Number(state.selectedChildId);
    const [transcriptResult] = await Promise.allSettled([
      GradeReportAPI.getTranscript(studentId, { all_terms: 1 }),
    ]);
    if (requestId !== state.requestId) return;

    if (transcriptResult.status === 'rejected') {
      console.error('Failed to load child transcript:', transcriptResult.reason);
      state.transcript = null;
      state.report = null;
      resetResults('Could not load grades for this child. Please refresh and try again.');
      setStatus('Could not load grades. Please refresh and try again.', true);
      return;
    }

    state.transcript = unwrap(transcriptResult.value) || {};
    const selectedReport = publishedReports().find((report) =>
      String(report.academic_year_id) === state.selectedYearId
      && String(report.semester_id) === state.selectedSemesterId
    );
    if (!selectedReport) {
      state.report = null;
      renderResults();
      const childName = child.full_name || child.student_name || 'selected child';
      setStatus(`No published report is available for ${childName} in the selected term.`);
      return;
    }

    let reportResult;
    try {
      reportResult = { status: 'fulfilled', value: await GradeReportAPI.getReportCard(studentId, {
        academic_year_id: state.selectedYearId,
        semester_id: state.selectedSemesterId,
      }) };
    } catch (reason) {
      reportResult = { status: 'rejected', reason };
    }
    if (requestId !== state.requestId) return;
    if (reportResult.status === 'rejected') {
      console.error('Failed to load selected child report card:', reportResult.reason);
    }

    const requestedReport = reportResult.status === 'fulfilled'
      ? unwrap(reportResult.value)
      : null;
    state.report = isPublished(requestedReport) ? requestedReport : selectedReport;
    renderResults();
    const childName = child.full_name || child.student_name || 'selected child';
    setStatus(reportResult.status === 'rejected'
      ? 'Detailed report data could not be loaded; showing available published history.'
      : state.report
        ? `Showing published results for ${childName}.`
        : `No published report is available for ${childName} in the selected term.`,
    reportResult.status === 'rejected');
  }

  function isPublished(report) {
    return !!report && Number(report.is_published ?? report.published ?? 0) === 1;
  }

  function publishedReports() {
    const reports = Array.isArray(state.transcript?.reports) ? state.transcript.reports : [];
    return reports.filter(isPublished).sort((a, b) => {
      const yearCompare = Number(a.academic_year_id || 0) - Number(b.academic_year_id || 0);
      return yearCompare || Number(a.semester_id || 0) - Number(b.semester_id || 0);
    });
  }

  function reportDetails(report) {
    return Array.isArray(report?.details) ? report.details : [];
  }

  function toNumber(value) {
    if (value == null || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function percentage(report) {
    const values = reportDetails(report)
      .map((row) => toNumber(row.percentage ?? row.average_percentage))
      .filter((value) => value != null);
    if (values.length) {
      return values.reduce((sum, value) => sum + value, 0) / values.length;
    }
    const rawSummary = report?.average_percentage ?? report?.percentage;
    if (rawSummary == null || rawSummary === '') return null;
    return toNumber(rawSummary);
  }

  function grade(report) {
    return String(report?.grade || report?.grade_letter || '—');
  }

  function formatPercent(value) {
    return value == null ? '—' : `${Number(value).toFixed(1)}%`;
  }

  function resetResults(message) {
    state.report = null;
    if (byId('pgAverage')) byId('pgAverage').textContent = '—';
    if (byId('pgGrade')) byId('pgGrade').textContent = '—';
    if (byId('pgRank')) byId('pgRank').textContent = '—';
    if (byId('pgAttendance')) byId('pgAttendance').textContent = '—';
    if (byId('pgSubjectSubtitle')) byId('pgSubjectSubtitle').textContent = message;
    if (byId('pgSubjectRows')) byId('pgSubjectRows').innerHTML =
      `<tr><td colspan="5"><div class="pg-empty">${esc(message)}</div></td></tr>`;
    if (byId('pgHistoryRows')) byId('pgHistoryRows').innerHTML =
      `<tr><td colspan="5"><div class="pg-empty">${esc(message)}</div></td></tr>`;
    renderTrend([]);
  }

  function renderLoading() {
    if (byId('pgSubjectRows')) byId('pgSubjectRows').innerHTML =
      '<tr><td colspan="5"><div class="pg-empty"><i class="fas fa-circle-notch fa-spin"></i> Loading grades...</div></td></tr>';
  }

  function renderResults() {
    renderCurrentReport();
    renderHistory();
    renderTrend(publishedReports());
  }

  function renderCurrentReport() {
    const report = state.report;
    const details = reportDetails(report);
    const average = percentage(report);
    if (byId('pgAverage')) byId('pgAverage').textContent = formatPercent(average);
    if (byId('pgGrade')) byId('pgGrade').textContent = grade(report);
    if (byId('pgRank')) byId('pgRank').textContent = report?.class_rank ?? report?.rank ?? '—';
    if (byId('pgAttendance')) byId('pgAttendance').textContent =
      formatPercent(toNumber(report?.attendance_percentage));
    if (byId('pgSubjectSubtitle')) {
      const child = selectedChild();
      byId('pgSubjectSubtitle').textContent = [
        child?.full_name || child?.student_name || 'Selected child',
        yearName(state.academicYears.find((row) => getId(row, ['academic_year_id', 'id']) === state.selectedYearId)),
        semesterName(state.semesters.find((row) => getId(row, ['semester_id', 'id']) === state.selectedSemesterId)),
      ].filter(Boolean).join(' · ');
    }

    const tbody = byId('pgSubjectRows');
    if (!tbody) return;
    if (!report) {
      tbody.innerHTML = '<tr><td colspan="5"><div class="pg-empty">No published grades for the selected term.</div></td></tr>';
      return;
    }
    if (!details.length) {
      tbody.innerHTML = '<tr><td colspan="5"><div class="pg-empty">The report is published, but no subject breakdown is available.</div></td></tr>';
      return;
    }
    tbody.innerHTML = details.map((row) => {
      const subject = row.subject_name || row.subject_code || row.name || 'Subject';
      const score = toNumber(row.total_score ?? row.score ?? row.marks ?? row.mark);
      const pct = toNumber(row.percentage ?? row.average_percentage);
      return `<tr>
        <td>${esc(subject)}</td>
        <td>${score == null ? '—' : esc(score.toFixed(2))}</td>
        <td>${esc(formatPercent(pct))}</td>
        <td><span class="pg-badge">${esc(row.grade || row.grade_letter || '—')}</span></td>
        <td>${esc(row.remarks || row.grade_description || '—')}</td>
      </tr>`;
    }).join('');
  }

  function renderHistory() {
    const tbody = byId('pgHistoryRows');
    if (!tbody) return;
    const reports = publishedReports();
    if (!reports.length) {
      tbody.innerHTML = '<tr><td colspan="5"><div class="pg-empty">No published report history is available.</div></td></tr>';
      return;
    }
    tbody.innerHTML = reports.map((report) => {
      const yearId = String(report.academic_year_id || '');
      const semesterId = String(report.semester_id || '');
      const yearLabel = report.academic_year || report.year_name
        || yearName(state.academicYears.find((row) => getId(row, ['academic_year_id', 'id']) === yearId));
      const termLabel = report.semester_name || report.semester
        || semesterName(state.semesters.find((row) => getId(row, ['semester_id', 'id']) === semesterId));
      return `<tr data-year="${esc(yearId)}" data-semester="${esc(semesterId)}" tabindex="0" role="button" aria-label="View ${esc(yearLabel)} ${esc(termLabel)} grades">
        <td><strong>${esc(yearLabel)}</strong><br><span style="color:#64748b">${esc(termLabel)}</span></td>
        <td>${esc(formatPercent(percentage(report)))}</td>
        <td><span class="pg-badge">${esc(grade(report))}</span></td>
        <td>${esc(report.class_rank ?? report.rank ?? '—')}</td>
        <td>${esc(formatPercent(toNumber(report.attendance_percentage)))}</td>
      </tr>`;
    }).join('');
  }

  function renderTrend(reports) {
    const canvas = byId('pgTrend');
    const empty = byId('pgTrendEmpty');
    if (!canvas || typeof Chart === 'undefined') {
      if (empty) empty.textContent = reports.length ? 'Trend chart is unavailable.' : 'Historical data will appear here.';
      return;
    }
    if (trendChart) {
      trendChart.destroy();
      trendChart = null;
    }
    const rows = reports.map((report) => ({
      label: `${report.academic_year || report.year_name || 'Year'} · ${report.semester_name || report.semester || 'Semester'}`,
      average: percentage(report),
    })).filter((row) => row.average != null);
    if (!rows.length) {
      if (empty) {
        empty.textContent = 'No historical averages available.';
        empty.style.display = '';
      }
      return;
    }
    if (empty) empty.style.display = 'none';
    trendChart = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: {
        labels: rows.map((row) => row.label),
        datasets: [{
          label: 'Average',
          data: rows.map((row) => row.average),
          borderColor: '#2563eb',
          backgroundColor: 'rgba(37,99,235,.14)',
          fill: true,
          tension: .3,
          pointRadius: 4,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: { y: { min: 0, max: 100, ticks: { callback: (value) => `${value}%` } } },
        plugins: { legend: { display: false } },
      },
    });
  }

  function chooseHistoryTerm(row) {
    const yearId = row.dataset.year || '';
    const semesterId = row.dataset.semester || '';
    if (!yearId || !semesterId) return;
    state.selectedYearId = yearId;
    if (byId('pgYear')) byId('pgYear').value = yearId;
    populateTerms();
    state.selectedSemesterId = semesterId;
    if (byId('pgSemester')) byId('pgSemester').value = semesterId;
    loadGrades();
  }

  function bindEvents() {
    byId('pgChild')?.addEventListener('change', (event) => {
      state.selectedChildId = event.target.value || '';
      loadGrades();
    });
    byId('pgYear')?.addEventListener('change', (event) => {
      state.selectedYearId = event.target.value || '';
      state.selectedSemesterId = '';
      populateTerms();
      loadGrades();
    });
    byId('pgSemester')?.addEventListener('change', (event) => {
      state.selectedSemesterId = event.target.value || '';
      loadGrades();
    });
    byId('pgRefresh')?.addEventListener('click', () => {
      loadBootstrap().catch(handleInitializationError);
    });
    byId('pgPrint')?.addEventListener('click', () => window.print());
    byId('pgHistoryRows')?.addEventListener('click', (event) => {
      const row = event.target.closest('tr[data-year]');
      if (row) chooseHistoryTerm(row);
    });
    byId('pgHistoryRows')?.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const row = event.target.closest('tr[data-year]');
      if (!row) return;
      event.preventDefault();
      chooseHistoryTerm(row);
    });
  }

  function handleInitializationError(error) {
    console.error('Failed to initialize parent grades:', error);
    setStatus(error?.message || 'Failed to load grades. Please refresh and try again.', true);
    resetResults('Unable to load grades.');
  }

  function initialize() {
    const root = byId('parentGradesPageRoot');
    if (!root || root.dataset.bound === '1') return;
    root.dataset.bound = '1';
    bindEvents();
    loadBootstrap().catch(handleInitializationError);
  }

  document.addEventListener('DOMContentLoaded', initialize);
  document.addEventListener('page:loaded', (event) => {
    if (event.detail?.page === 'grades') initialize();
  });
})();
