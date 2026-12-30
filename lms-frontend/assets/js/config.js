// fixerMarker: 2026-11-22 quiz-share-export-results-bank-picker
// fixerMarker: 2026-11-29 material-upload-preview-fix
/* ============================================
   API Configuration
============================================ */

const APP_NAME = 'Ghana SHS LMS';

// Environment & API URL are injected by env.js, which must be loaded before this script.
// API_BASE_URL may be:
//   - "auto" or empty -> derive the API origin from the page's own host, so one
//     build works from localhost, a LAN IP, or any hostname without a rebuild
//   - a single URL    -> used as-is (for example https://api.example.com)
//   - a comma list    -> first entry is the primary host, the rest are fallbacks
const _env        = (typeof window !== 'undefined' && window.ENV_CONFIG) || {};
const APP_ENV     = _env.APP_ENV      || 'development';

const API_FALLBACK_PORT = 8081;

function buildApiBaseCandidates(configuredValue) {
    const configured = String(configuredValue || '').trim();
    const explicit = configured
        .split(',')
        .map((value) => value.trim().replace(/\/+$/, ''))
        .filter((value) => value !== '' && value.toLowerCase() !== 'auto');

    if (explicit.length > 0) {
        return explicit;
    }

    if (typeof window !== 'undefined' && window.location) {
        const protocol = window.location.protocol === 'https:' ? 'https:' : 'http:';
        const hostname = String(window.location.hostname || '').trim();
        if (hostname) {
            return [`${protocol}//${hostname}:${API_FALLBACK_PORT}`];
        }
    }

    return [];
}

const API_BASE_CANDIDATES = buildApiBaseCandidates(_env.API_BASE_URL);
const API_BASE_URL = API_BASE_CANDIDATES[0] || '';

function getApiAssetOrigin() {
    const base = String(API_BASE_URL || '').trim().replace(/\/+$/, '');
    return /\/api$/i.test(base) ? base.slice(0, -4) : base;
}

function getAssetInstitutionId() {
    let user = null;
    try {
        user = typeof Auth !== 'undefined' && typeof Auth.getUser === 'function'
            ? Auth.getUser()
            : null;
    } catch (_) {
        user = null;
    }
    return Number(user && user.institution_id) || 0;
}

// Browser-facing question images use the public /uploads alias served by the API.
// Stored rows may still contain the authenticated /api/upload form, so normalize
// every known shape to an absolute public URL.
function resolveQuestionImageUrl(rawPath) {
    const value = String(rawPath == null ? '' : rawPath).trim();
    if (!value) {
        return '';
    }
    if (/^https?:\/\//i.test(value)) {
        return value;
    }

    let path = /^uploads\//i.test(value) ? '/' + value : value;

    if (path.startsWith('/api/upload/')) {
        const parts = path.split('/').filter(Boolean).slice(2);
        if (!parts.length) {
            return '';
        }
        if (!/^\d+$/.test(parts[0])) {
            const institutionId = getAssetInstitutionId();
            if (!institutionId) {
                return value;
            }
            parts.unshift(String(institutionId));
        }
        path = '/uploads/' + parts.join('/');
    } else if (!path.startsWith('/uploads/') && !path.includes('/')) {
        const institutionId = getAssetInstitutionId();
        if (!institutionId) {
            return value;
        }
        path = '/uploads/' + institutionId + '/quiz-questions/' + path;
    }

    const origin = getApiAssetOrigin();
    if (!origin) {
        return path;
    }
    return origin + (path.startsWith('/') ? path : '/' + path);
}

// Course-material URLs are served by the API origin, not by the static
// frontend. Normalize every stored shape to an absolute public /uploads/ URL.
function resolveMaterialUploadUrl(rawPath) {
    const value = String(rawPath == null ? '' : rawPath).trim();
    if (!value) {
        return '';
    }
    if (/^https?:\/\//i.test(value) || /^\/\//.test(value)) {
        return value;
    }

    let path = value;
    let suffix = '';
    const suffixIndex = path.search(/[?#]/);
    if (suffixIndex >= 0) {
        suffix = path.slice(suffixIndex);
        path = path.slice(0, suffixIndex);
    }

    path = path.replace(/^\/+/, '');
    if (/^api\/upload\//i.test(path)) {
        path = path.slice('api/upload/'.length);
    }
    if (!path) {
        return '';
    }

    const normalized = /^uploads\//i.test(path)
        ? path
        : 'uploads/' + path;
    const origin = getApiAssetOrigin();
    if (!origin) {
        return '/' + normalized + suffix;
    }
    return origin + '/' + normalized + suffix;
}


// API Endpoints
const API_ENDPOINTS = {
    // Authentication
    AUTH_LOGIN: '/api/auth/login',
    AUTH_MFA_LOGIN: '/api/auth/login/2fa',
    AUTH_LOGOUT: '/api/auth/logout',
    AUTH_REFRESH: '/api/auth/refresh',
    AUTH_ME: '/api/auth/me',
    AUTH_MFA_STATUS: '/api/auth/mfa/status',
    AUTH_MFA_SETUP: '/api/auth/mfa/setup',
    AUTH_MFA_CONFIRM: '/api/auth/mfa/confirm',
    AUTH_MFA_RECOVERY_CODES: '/api/auth/mfa/recovery-codes',
    AUTH_MFA_DISABLE: '/api/auth/mfa/disable',
    AUTH_REGISTER: '/api/auth/register',
    AUTH_REGISTER_OPTIONS: '/api/auth/register/options',
    AUTH_VERIFY_EMAIL: '/api/auth/verify-email',
    AUTH_RESEND_EMAIL_VERIFICATION: '/api/auth/resend-email-verification',
    
    // Students
    STUDENTS: '/api/students',
    STUDENT_BY_UUID: (uuid) => `/api/students/${uuid}`,
    STUDENT_STATUS: (uuid) => `/api/students/${uuid}/status`,
    STUDENT_COMPLETE: (uuid) => `/api/students/${uuid}/complete`,
    STUDENT_COURSES: (uuid) => `/api/students/${uuid}/courses`,
    STUDENT_ATTENDANCE_STATS: (studentId) => `/api/students/${studentId}/attendance/stats`,
    STUDENT_RESULTS: (studentId) => `/api/students/${studentId}/results`,
    STUDENT_GENERATE_ID: '/api/students/generate-id',

    // Teachers
    TEACHERS: '/api/teachers',
    TEACHER_BY_UUID: (uuid) => `/api/teachers/${uuid}`,
    TEACHER_GENERATE_ID: '/api/teachers/generate-id',
    TEACHER_COURSES: (uuid) => `/api/teachers/${uuid}/courses`,
    TEACHER_SCHEDULE: (uuid) => `/api/teachers/${uuid}/schedule`,
    TEACHER_PERFORMANCE: (uuid) => `/api/teachers/${uuid}/performance`,
    TEACHER_SUBJECTS: (id) => `/api/teachers/${id}/subjects`,

    // Subjects
    SUBJECTS: '/api/subjects',
    SUBJECT_BY_UUID: (uuid) => `/api/subjects/${uuid}`,
    SUBJECT_TEACHERS: (id) => `/api/subjects/${id}/teachers`,

    // Teacher-Subject assignments
    TEACHER_SUBJECT: '/api/teacher-subjects',
    TEACHER_SUBJECT_BY_ID: (id) => `/api/teacher-subjects/${id}`,
    TEACHER_SUBJECT_BANNERS: '/api/teacher/subject-banners',
    TEACHER_SUBJECT_BANNER_BY_SUBJECT: (subjectId) => `/api/teacher/subject-banners/${subjectId}`,
    SUBJECT_BANNERS: '/api/subject-banners',

    // Class-Subjects (course records — each links a class section + subject + assigned teacher)
    CLASS_SUBJECTS: '/api/class-subjects',
    CLASS_SUBJECT_BY_ID: (id) => `/api/class-subjects/${id}`,

    // Academic Year & Semester
    ACADEMIC_YEARS: '/api/academic-years',
    ACADEMIC_YEAR_CURRENT: '/api/academic-years/current',
    SEMESTERS: '/api/semesters',
    SEMESTER_CURRENT: '/api/semesters/current',

    // Classes
    CLASSES: '/api/classes',
    CLASS_BY_UUID: (uuid) => `/api/classes/${uuid}`,
    CLASS_ASSIGN_TEACHER: (uuid) => `/api/classes/${uuid}/assign-teacher`,

    // Programs
    PROGRAMS: '/api/programs',
    PROGRAMS_ACTIVE: '/api/programs/active',
    PROGRAM_BY_ID: (id) => `/api/programs/${id}`,

    // Parents
    PARENTS: '/api/parents',
    PARENT_BY_ID: (id) => `/api/parents/${id}`,
    PARENT_STUDENTS: (parentId) => `/api/parents/${parentId}/students`,
    PARENT_ASSIGNMENTS: '/api/parent/assignments',
    PARENT_STUDENT_REL: '/api/parent-students',
    PARENT_STUDENT_REL_BY_ID: (id) => `/api/parent-students/${id}`,

    // Users
    USERS: '/api/users',
    USER_IMPORT: '/api/users/import',
    USER_BY_ID: (id) => `/api/users/${id}`,
    USER_PROFILE: '/api/users/profile',
    USER_ACTIVITY: (uuid) => `/api/users/${uuid}/activity`,
    USER_RESET_PASSWORD: (uuid) => `/api/users/${uuid}/reset-password`,
    USER_VERIFY_EMAIL: (uuid) => `/api/users/${uuid}/verify-email`,

    // Auth actions
    AUTH_CHANGE_PASSWORD: '/api/auth/change-password',
    AUTH_SESSIONS: '/api/auth/sessions',
    AUTH_SESSIONS_REVOKE_OTHERS: '/api/auth/sessions/revoke-others',
    AUTH_SESSION_BY_ID: (id) => `/api/auth/sessions/${id}`,
    FILE_UPLOAD: '/api/upload',

    // Admin Activity (institution-level audit trail)
    ADMIN_ACTIVITY: '/api/admin-activity',
    ADMIN_ACTIVITY_RECENT: '/api/admin-activity/recent',
    ADMIN_ACTIVITY_BY_TYPE: (type) => `/api/admin-activity/type/${type}`,

    // Dashboard
    DASHBOARD_ADMIN: '/api/dashboard/admin',

    // Roles & Institutions
    ROLES: '/api/roles',
    INSTITUTIONS: '/api/institutions',
    // Permissions
    PERMISSIONS: '/api/permissions',
    PERMISSION_BY_ID: (id) => `/api/permissions/${id}`,
    // Superadmin users
    SUPERADMIN_USERS: '/api/superadmin/users',
    SUPERADMIN_USER_BY_ID: (id) => `/api/superadmin/users/${id}`,
    SUPERADMIN_USER_VERIFY_EMAIL: (uuid) => `/api/superadmin/users/${uuid}/verify-email`,

    // Superadmin Activity
    SUPERADMIN_ACTIVITY: '/api/superadmin-activity',
    SUPERADMIN_ACTIVITY_BY_ID: (id) => `/api/superadmin-activity/${id}`,
    SUPERADMIN_ACTIVITY_RECENT: '/api/superadmin-activity/recent',
    SUPERADMIN_ACTIVITY_STATS: '/api/superadmin-activity/stats',
    SUPERADMIN_ACTIVITY_BY_TYPE: (type) => `/api/superadmin-activity/type/${type}`,
    SUPERADMIN_ACTIVITY_BY_SEVERITY: (severity) => `/api/superadmin-activity/severity/${severity}`,
    SUPERADMIN_ACTIVITY_BY_PERFORMER: (userId) => `/api/superadmin-activity/performer/${userId}`,
    SUPERADMIN_ACTIVITY_CLEANUP: '/api/superadmin-activity/cleanup',
    DATABASE_MANAGEMENT: '/api/database-management',

    // Admin Activity
    ADMIN_ACTIVITY: '/api/admin-activity',
    ADMIN_ACTIVITY_BY_ID: (id) => `/api/admin-activity/${id}`,
    ADMIN_ACTIVITY_RECENT: '/api/admin-activity/recent',
    ADMIN_ACTIVITY_STATS: '/api/admin-activity/stats',
    ADMIN_ACTIVITY_BY_TYPE: (type) => `/api/admin-activity/type/${type}`,
    ADMIN_ACTIVITY_BY_SEVERITY: (severity) => `/api/admin-activity/severity/${severity}`,
    ADMIN_ACTIVITY_BY_PERFORMER: (userId) => `/api/admin-activity/performer/${userId}`,
    ADMIN_ACTIVITY_CLEANUP: '/api/admin-activity/cleanup',

    // Login Activity
    LOGIN_ACTIVITY_MY_HISTORY: '/api/login-activity/my-history',

    // Teacher Activity
    TEACHER_ACTIVITY: '/api/teacher-activity',
    TEACHER_ACTIVITY_BY_ID: (id) => `/api/teacher-activity/${id}`,
    TEACHER_ACTIVITY_RECENT: '/api/teacher-activity/recent',
    TEACHER_ACTIVITY_STATS: '/api/teacher-activity/stats',
    TEACHER_ACTIVITY_BY_TYPE: (type) => `/api/teacher-activity/type/${type}`,
    TEACHER_ACTIVITY_BY_SEVERITY: (severity) => `/api/teacher-activity/severity/${severity}`,
    TEACHER_ACTIVITY_BY_PERFORMER: (userId) => `/api/teacher-activity/performer/${userId}`,
    TEACHER_ACTIVITY_CLEANUP: '/api/teacher-activity/cleanup',

    // Student Activity
    STUDENT_ACTIVITY: '/api/student-activity',
    STUDENT_ACTIVITY_BY_ID: (id) => `/api/student-activity/${id}`,
    STUDENT_ACTIVITY_RECENT: '/api/student-activity/recent',
    STUDENT_ACTIVITY_STATS: '/api/student-activity/stats',
    STUDENT_ACTIVITY_BY_TYPE: (type) => `/api/student-activity/type/${type}`,
    STUDENT_ACTIVITY_BY_SEVERITY: (severity) => `/api/student-activity/severity/${severity}`,
    STUDENT_ACTIVITY_BY_PERFORMER: (userId) => `/api/student-activity/performer/${userId}`,
    STUDENT_ACTIVITY_CLEANUP: '/api/student-activity/cleanup',

    // Parent Activity
    PARENT_ACTIVITY: '/api/parent-activity',
    PARENT_ACTIVITY_BY_ID: (id) => `/api/parent-activity/${id}`,
    PARENT_ACTIVITY_RECENT: '/api/parent-activity/recent',
    PARENT_ACTIVITY_STATS: '/api/parent-activity/stats',
    PARENT_ACTIVITY_BY_TYPE: (type) => `/api/parent-activity/type/${type}`,
    PARENT_ACTIVITY_BY_SEVERITY: (severity) => `/api/parent-activity/severity/${severity}`,
    PARENT_ACTIVITY_BY_PERFORMER: (userId) => `/api/parent-activity/performer/${userId}`,
    PARENT_ACTIVITY_CLEANUP: '/api/parent-activity/cleanup',

    // Courses
    COURSES: '/api/courses',
    COURSE_BY_ID: (id) => `/api/courses/${id}`,
    MY_COURSES: '/api/courses/my',

    // Assignments
    ASSIGNMENTS: '/api/assignments',
    ASSIGNMENTS_MY: '/api/assignments/my',
    ASSIGNMENTS_BY_COURSE: (courseId) => `/api/courses/${courseId}/assignments`,
    ASSIGNMENT_BY_ID: (id) => `/api/assignments/${id}`,
    ASSIGNMENT_SUBMIT: (id) => `/api/assignments/${id}/submit`,
    ASSIGNMENT_SUBMISSIONS: (id) => `/api/assignments/${id}/submissions`,
    ASSIGNMENT_SUBMISSIONS_ANALYTICS: (id) => `/api/assignments/${id}/submissions/analytics`,
    ASSIGNMENT_SUBMISSIONS_PUBLISH: (id) => `/api/assignments/${id}/submissions/publish`,
    ASSIGNMENT_SUBMISSIONS_DOWNLOAD_ALL: (id) => `/api/assignments/${id}/submissions/download-all`,
    ASSIGNMENT_SUBMISSIONS_EXPORT_GRADES: (id) => `/api/assignments/${id}/submissions/export-grades`,
    ASSIGNMENT_SUBMISSIONS_BULK_GRADE: (id) => `/api/assignments/${id}/submissions/bulk-grade`,
    ASSIGNMENT_SUBMISSION_GRADE: (id) => `/api/assignment-submissions/${id}/grade`,

    // Assessments
    ASSESSMENTS: '/api/assessments',
    ASSESSMENT_BY_ID: (id) => `/api/assessments/${id}`,
    ASSESSMENT_SUBMIT: (id) => `/api/assessments/${id}/submit`,
    ASSESSMENT_SUBMISSIONS: (id) => `/api/assessments/${id}/submissions`,

    // Quizzes
    QUIZZES: '/api/quizzes',
    QUIZ_BY_ID: (id) => `/api/quizzes/${id}`,
    QUIZ_SHARES: (id) => `/api/quizzes/${id}/shares`,
    COURSE_QUIZZES: (courseId) => `/api/courses/${courseId}/quizzes`,
    QUIZ_QUESTIONS: (id) => `/api/quizzes/${id}/questions`,
    QUIZ_QUESTION_IMPORT: (id) => `/api/quizzes/${id}/questions/import`,
    QUIZ_QUESTION_EXPORT: (id) => `/api/quizzes/${id}/questions/export`,
    QUIZ_QUESTION_IMPORT_TEMPLATE: (id) => `/api/quizzes/${id}/questions/import-template`,
    QUIZ_QUESTION_BY_ID: (id) => `/api/quiz-questions/${id}`,
    QUIZ_RESULTS: (id) => `/api/quizzes/${id}/results`,
    QUIZ_START: (id) => `/api/quizzes/${id}/start`,
    QUIZ_SUBMISSION_SUBMIT: (submissionId) => `/api/quiz-submissions/${submissionId}/submit`,
    QUIZ_SUBMISSION_BY_ID: (submissionId) => `/api/quiz-submissions/${submissionId}`,
    QUIZ_SUBMISSION_QUESTIONS: (submissionId) => `/api/quiz-submissions/${submissionId}/questions`,
    QUIZ_SUBMISSION_POLICY: (submissionId) => `/api/quiz-submissions/${submissionId}/policy`,
    QUIZ_SUBMISSION_PROGRESS: (submissionId) => `/api/quiz-submissions/${submissionId}/progress`,
    QUIZ_SUBMISSION_PAGE: (submissionId) => `/api/quiz-submissions/${submissionId}/page`,
    QUIZ_MY_ATTEMPTS: (id) => `/api/quizzes/${id}/my-attempts`,
    QUIZ_QUESTION_LINK: (id) => `/api/quizzes/${id}/questions/link`,

    // Question bank (Phase 1C)
    QUESTION_BANK_QUESTIONS: '/api/question-bank/questions',
    QUESTION_BANK_QUESTION_IMPORT: '/api/question-bank/questions/import',
    QUESTION_BANK_QUESTION_EXPORT: '/api/question-bank/questions/export',
    QUESTION_BANK_QUESTION_IMPORT_TEMPLATE: '/api/question-bank/questions/import-template',
    QUESTION_BANK_QUESTION: (id) => `/api/question-bank/questions/${id}`,
    QUESTION_BANK_ARCHIVE: (id) => `/api/question-bank/questions/${id}/archive`,
    QUESTION_BANK_CATEGORIES: '/api/question-bank/categories',
    QUESTION_BANK_CATEGORY: (id) => `/api/question-bank/categories/${id}`,
    QUESTION_BANK_TOPICS: '/api/question-bank/topics',
    QUESTION_BANK_TOPIC: (id) => `/api/question-bank/topics/${id}`,

    // Assessment Categories
    ASSESSMENT_CATEGORIES: '/api/assessment-categories',
    ASSESSMENT_CATEGORY_BY_ID: (id) => `/api/assessment-categories/${id}`,

    // Teacher Assessment Endpoints
    TEACHER_ASSESSMENT_CATEGORIES: '/api/teacher/assessment-categories',
    TEACHER_CLASSES_SUBJECTS: '/api/teacher/classes-subjects',
    TEACHER_STUDENTS: '/api/teacher/students',
    TEACHER_EXISTING_ASSESSMENTS: '/api/teacher/assessments/existing',
    TEACHER_IMPORT_ASSESSMENTS: '/api/teacher/assessments/import',
    TEACHER_EXPORT_ASSESSMENTS: '/api/teacher/assessments/export',
    TEACHER_ASSIGNMENTS_QUIZZES: '/api/teacher/assignments-quizzes',
    TEACHER_SAVE_ASSESSMENTS: '/api/teacher/assessments/save',
    TEACHER_PUBLISH_ASSESSMENTS: '/api/teacher/assessments/publish',
    TEACHER_SUBMIT_FOR_APPROVAL_ASSESSMENTS: '/api/teacher/assessments/submit-for-approval',
    TEACHER_APPROVE_ASSESSMENTS: '/api/teacher/assessments/approve',

    // Submissions
    SUBMISSIONS: '/api/submissions',
    SUBMISSION_BY_ID: (id) => `/api/submissions/${id}`,
    SUBMISSION_GRADE: (id) => `/api/submissions/${id}/grade`,
    SUBMISSION_FEEDBACK: (id) => `/api/submissions/${id}/feedback`,
    SUBMISSION_DOWNLOAD: (id) => `/api/submissions/${id}/download`,

    // Grades
    GRADES: '/api/grades',
    STUDENT_GRADES: (studentId) => `/api/grades/student/${studentId}`,
    GRADE_CATEGORIES: '/api/grade-categories',
    GRADE_CATEGORY_BY_ID: (id) => `/api/grade-categories/${id}`,
    GRADE_SCALES: '/api/grade-scales',
    GRADE_SCALE_BY_ID: (id) => `/api/grade-scales/${id}`,
    GRADE_REPORTS: '/api/grade-reports',
    GRADE_REPORTS_STATS: '/api/grade-reports/stats',
    GRADE_REPORTS_CLASS: (classId) => `/api/grade-reports/class/${classId}`,
    GRADE_REPORT_BY_UUID: (uuid) => `/api/grade-reports/${uuid}`,
    GRADE_REPORTS_STUDENT_REPORT_CARD: (studentId) => `/api/grade-reports/student/${studentId}/report-card`,
    GRADE_REPORTS_STUDENT_TRANSCRIPT: (studentId) => `/api/grade-reports/student/${studentId}/transcript`,
    GRADE_REPORTS_GENERATE: '/api/grade-reports/generate',
    GRADE_REPORTS_BULK_GENERATE: '/api/grade-reports/bulk-generate',
    GRADE_REPORTS_PUBLISH: (uuid) => `/api/grade-reports/${uuid}/publish`,
    REPORT_SCHEDULE_TYPES: '/api/report-schedules/types',
    REPORT_SCHEDULES: '/api/report-schedules',
    REPORT_SCHEDULE_STATUS: (id) => `/api/report-schedules/${id}/status`,
    REPORT_SCHEDULE_BY_ID: (id) => `/api/report-schedules/${id}`,
    COURSE_STUDENT_FINAL_SCORE: (courseId, studentId) => `/api/courses/${courseId}/students/${studentId}/final-score`,

    // Attendance
    ATTENDANCE: '/api/attendance',
    STUDENT_ATTENDANCE: (studentId) => `/api/students/${studentId}/attendance`,

    // Announcements
    ANNOUNCEMENTS: '/api/announcements',
    PLATFORM_ANNOUNCEMENTS: '/api/superadmin/announcements',

    // Events / Calendar
    EVENTS: '/api/events',
    EVENT_BY_UUID: (uuid) => `/api/events/${uuid}`,
    EVENTS_UPCOMING: '/api/events/upcoming',
    EVENTS_CALENDAR: '/api/events/calendar',
    EVENTS_ACADEMIC_CALENDAR: '/api/events/academic-calendar',
    EVENTS_BY_TYPE: (type) => `/api/events/type/${type}`,

    // Messages
    MESSAGES: '/api/messages',
    MESSAGES_INBOX: '/api/messages/inbox',
    MESSAGES_SENT: '/api/messages/sent',
    MESSAGES_UNREAD_COUNT: '/api/messages/unread-count',
    MESSAGE_CONVERSATION: (userId) => `/api/messages/conversation/${userId}`,
    MESSAGE_BY_UUID: (uuid) => `/api/messages/${uuid}`,
    MESSAGE_MARK_READ: (uuid) => `/api/messages/${uuid}/read`,
    MESSAGE_DELETE: (uuid) => `/api/messages/${uuid}`,
    SEND_MESSAGE: '/api/messages',

    // Chat rooms
    CHAT_ROOMS: '/api/chat/rooms',
    CHAT_ROOM_BY_UUID: (uuid) => `/api/chat/rooms/${uuid}`,
    CHAT_ROOM_MEMBERS: (uuid) => `/api/chat/rooms/${uuid}/members`,
    CHAT_ROOM_MEMBER_BY_USER: (uuid, userId) => `/api/chat/rooms/${uuid}/members/${userId}`,
    CHAT_ROOM_MESSAGES: (uuid) => `/api/chat/rooms/${uuid}/messages`,
    CHAT_MESSAGE_EDIT: (uuid) => `/api/chat/messages/${uuid}`,
    CHAT_MESSAGE_REPLY: (uuid) => `/api/chat/messages/${uuid}/reply`,
    CHAT_MESSAGE_FORWARD: (uuid) => `/api/chat/messages/${uuid}/forward`,
    CHAT_MESSAGE_MARK_READ: (uuid) => `/api/chat/messages/${uuid}/read`,
    CHAT_MESSAGE_DELETE: (uuid) => `/api/chat/messages/${uuid}`,

    // Notifications
    NOTIFICATIONS: '/api/notifications',
    NOTIFICATION_SUMMARY: '/api/notifications/summary',
    NOTIFICATION_UNREAD_COUNT: '/api/notifications/unread-count',
    NOTIFICATION_BY_ID: (id) => `/api/notifications/${id}`,
    NOTIFICATION_MARK_READ: (id) => `/api/notifications/${id}/read`,
    NOTIFICATION_MARK_ALL_READ: '/api/notifications/read-all',
    NOTIFICATION_DELETE_READ: '/api/notifications/read',
    NOTIFICATION_PREFERENCES: '/api/notification-preferences',
    
    // Dashboard Stats
    SUPER_ADMIN_STATS: '/api/dashboard/superadmin',
    ADMIN_STATS: '/api/dashboard/admin',
    TEACHER_STATS: '/api/dashboard/teacher',
    STUDENT_STATS: '/api/dashboard/student',
    PARENT_STATS: '/api/dashboard/parent',
};

// Storage Keys
const STORAGE_KEYS = {
    ACCESS_TOKEN: 'lms_access_token',
    REFRESH_TOKEN: 'lms_refresh_token',
    USER_DATA: 'lms_user_data',
    REMEMBER_ME: 'lms_remember_me',
};

// User Roles
const USER_ROLES = {
    SUPER_ADMIN: 'super_admin',
    ADMIN: 'admin',
    TEACHER: 'teacher',
    STUDENT: 'student',
    PARENT: 'parent',
};

// Alert Types
const ALERT_TYPES = {
    SUCCESS: 'success',
    ERROR: 'error',
    WARNING: 'warning',
    INFO: 'info',
};

// Request Timeout (ms)
const REQUEST_TIMEOUT = 30000; // 30 seconds

// Pagination
const DEFAULT_PAGE_SIZE = 20;

// Demo Credentials (local development only).
// Values are generated into env.js from lms-frontend/.env and are never committed.
const DEMO_CREDENTIALS = (
    APP_ENV === 'development' &&
    _env.DEMO_CREDENTIALS &&
    typeof _env.DEMO_CREDENTIALS === 'object'
) ? _env.DEMO_CREDENTIALS : {};

// Export configuration
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        APP_ENV,
        APP_NAME,
        API_BASE_URL,
        API_BASE_CANDIDATES,
        getApiAssetOrigin,
        resolveMaterialUploadUrl,
        API_ENDPOINTS,
        STORAGE_KEYS,
        USER_ROLES,
        ALERT_TYPES,
        REQUEST_TIMEOUT,
        DEFAULT_PAGE_SIZE,
        DEMO_CREDENTIALS,
    };
}
