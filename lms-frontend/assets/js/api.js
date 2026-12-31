// fixerMarker: 2026-11-22 quiz-share-export-results-bank-picker
// fixerMarker: 2026-11-29 material-preview-libreoffice
/* ============================================
   API Service Layer
   HTTP request wrapper with authentication
============================================ */

class APIService {
    constructor() {
        this.baseURL = this.normalizeBaseURL(API_BASE_URL);
        this.baseCandidates = this.buildBaseCandidates();
        this.timeout = REQUEST_TIMEOUT;
    }

    normalizeBaseURL(url) {
        return String(url || '').trim().replace(/\/+$/, '');
    }

    buildBaseCandidates() {
        const candidates = [];
        const addCandidate = (value) => {
            // Accept comma-separated values defensively; config.js normally
            // already splits them into API_BASE_CANDIDATES.
            String(value || '').split(',').forEach((item) => {
                const normalized = this.normalizeBaseURL(item);
                if (normalized && normalized.toLowerCase() !== 'auto' && !candidates.includes(normalized)) {
                    candidates.push(normalized);
                }
            });
        };

        if (typeof API_BASE_CANDIDATES !== 'undefined' && Array.isArray(API_BASE_CANDIDATES)) {
            API_BASE_CANDIDATES.forEach(addCandidate);
        }
        addCandidate(API_BASE_URL);

        // Local fallbacks are a development convenience only. In production the
        // configured API_BASE_URL (or the host-derived origin) is authoritative.
        if (APP_ENV === 'development') {
            if (typeof window !== 'undefined' && window.location) {
                const protocol = window.location.protocol === 'https:' ? 'https:' : 'http:';
                const hostName = String(window.location.hostname || '').trim();
                if (hostName) {
                    addCandidate(`${protocol}//${hostName}:8000`);
                }
            }

            addCandidate('http://localhost:8000');
            addCandidate('http://127.0.0.1:8000');
        }

        return candidates;
    }

    isNetworkFetchFailure(error) {
        return error instanceof TypeError && String(error.message || '').toLowerCase().includes('fetch');
    }

    /**
     * Get authorization header
     */
    getAuthHeader() {
        let token = null;
        try {
            token = Auth.getToken();
        } catch (e) {
            console.warn('Auth.getToken threw, storage may be blocked', e);
            token = null;
        }
        return token ? { 'Authorization': `Bearer ${token}` } : {};
    }

    /**
     * Create fetch options
     */
    createOptions(method, data = null, customHeaders = {}) {
        const options = {
            method,
            headers: {
                'Content-Type': 'application/json',
                ...this.getAuthHeader(),
                ...customHeaders,
            },
        };

        if (data) {
            options.body = JSON.stringify(data);
        }

        return options;
    }

    /**
     * Handle API response
     */
    async handleResponse(response) {
        const contentType = response.headers.get('content-type');
        const isJSON = contentType && contentType.includes('application/json');
        
        const data = isJSON ? await response.json() : await response.text();

        if (!response.ok) {
            // Handle authentication errors
            if (response.status === 401) {
                // A 401 from the login endpoint means wrong credentials, not an expired session.
                // Skip the session-expired flow so the server's error message is shown instead.
                const isLoginEndpoint = response.url && response.url.includes('/api/auth/login');
                if (!isLoginEndpoint) {
                    // Clear auth state DIRECTLY — do NOT call Auth.logout() here because
                    // Auth.logout() makes another API call (POST /auth/logout) which would
                    // also get a 401, triggering this handler again → infinite loop.
                    try {
                        if (typeof Auth !== 'undefined') {
                            Auth.clearToken();
                            Auth.clearRefreshToken();
                            Auth.clearUser();
                        }
                        if (typeof stopTokenRefresh === 'function') stopTokenRefresh();
                    } catch (_) {}
                    try { sessionStorage.setItem('lms_session_expired', '1'); } catch (_) {}
                    window.location.href = '/auth/login.html';
                    const e = new Error('Session expired. Please login again.');
                    e.status = response.status;
                    e.body = data;
                    throw e;
                }
                // Login endpoint 401 — fall through to normal error message extraction below
            }

            // Extract error message
            const errorMessage = isJSON
                ? (() => {
                    const hasFieldErrors = data && data.errors && typeof data.errors === 'object';
                    if (hasFieldErrors) {
                        const details = Object.entries(data.errors)
                            .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
                            .join('; ');

                        if (data.message && data.message !== 'Validation failed') {
                            return `${data.message}${details ? ` - ${details}` : ''}`;
                        }

                        return details || data.message || data.error || 'An error occurred';
                    }

                    return data.message || data.error || 'An error occurred';
                })()
                : data || 'An error occurred';

            const err = new Error(errorMessage);
            err.status = response.status;
            if (isJSON) err.body = data;
            throw err;
        }

        return data;
    }

    /**
     * Make HTTP request with timeout
     */
    async request(url, options) {
        if (this.baseCandidates.length === 0) {
            throw new Error(
                'API_BASE_URL is not configured. Set it to "auto" (derive from the page host) ' +
                'or an explicit URL in lms-frontend/.env, then run ' +
                'node lms-frontend/scripts/generate-env.js.'
            );
        }

        let lastNetworkError = null;

        for (const baseURL of this.baseCandidates) {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), this.timeout);

            try {
                const response = await fetch(`${baseURL}${url}`, {
                    ...options,
                    signal: controller.signal,
                });

                clearTimeout(timeoutId);

                // Persist the first working base URL to avoid repeated fallback attempts.
                if (baseURL !== this.baseURL) {
                    this.baseURL = baseURL;
                }

                return await this.handleResponse(response);
            } catch (error) {
                clearTimeout(timeoutId);

                if (error.name === 'AbortError') {
                    throw new Error('Request timeout. Please try again.');
                }

                if (this.isNetworkFetchFailure(error)) {
                    lastNetworkError = error;
                    continue;
                }

                throw error;
            }
        }

        const corsHint = APP_ENV === 'development'
            ? ' Make sure the API server is running and CORS is configured for this origin.'
            : '';
        const configuredHost = this.baseURL ? ` Configured API host: ${this.baseURL}.` : '';
        const attemptedHosts = this.baseCandidates.length
            ? ` Tried: ${this.baseCandidates.join(', ')}.`
            : '';
        const errorMessage = 'Unable to reach the server. Check your connection.' + configuredHost + attemptedHosts + corsHint;

        const connectionError = new Error(errorMessage);
        if (lastNetworkError) {
            connectionError.cause = lastNetworkError;
        }
        throw connectionError;
    }

    /**
     * GET request
     */
    async get(url, params = null) {
        let queryString = '';
        if (params) {
            queryString = '?' + new URLSearchParams(params).toString();
        }

        return this.request(url + queryString, this.createOptions('GET'));
    }

    /**
     * POST request
     */
    async post(url, data) {
        return this.request(url, this.createOptions('POST', data));
    }

    /**
     * PUT request
     */
    async put(url, data) {
        return this.request(url, this.createOptions('PUT', data));
    }

    /**
     * DELETE request
     */
    async delete(url) {
        return this.request(url, this.createOptions('DELETE'));
    }

    /**
     * Upload file
     */
    async upload(url, formData) {
        let headers = {};
        try {
            const token = Auth.getToken();
            if (token) headers['Authorization'] = `Bearer ${token}`;
        } catch (e) {
            console.warn('Auth.getToken threw for upload', e);
        }

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), this.timeout);
        try {
            const response = await fetch(`${this.baseURL}${url}`, {
                method: 'POST',
                headers,
                body: formData, // Don't set Content-Type for FormData
                signal: controller.signal,
            });
            return await this.handleResponse(response);
        } finally {
            clearTimeout(timeoutId);
        }
    }

    /**
     * Download file
     */
    async download(url, filename) {
        try {
            const response = await fetch(`${this.baseURL}${url}`, {
                method: 'GET',
                headers: this.getAuthHeader(),
            });

            if (!response.ok) {
                throw new Error('Download failed');
            }

            const blob = await response.blob();
            const downloadUrl = window.URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = downloadUrl;
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            window.URL.revokeObjectURL(downloadUrl);
        } catch (error) {
            const message = error instanceof TypeError && error.message === 'Failed to fetch'
                ? 'The browser could not fetch the backup. Disable download-manager extensions such as IDM for localhost, then try again.'
                : error.message;
            throw new Error('Failed to download file: ' + message);
        }
    }
}

// Create singleton instance
const API = new APIService();

/* ============================================
   API Helper Functions
============================================ */

/**
 * Authentication APIs
 */
const AuthAPI = {
    login: (credentials) => API.post(API_ENDPOINTS.AUTH_LOGIN, credentials),
    completeMfaLogin: (data) => API.post(API_ENDPOINTS.AUTH_MFA_LOGIN, data),
    getMfaStatus: () => API.get(API_ENDPOINTS.AUTH_MFA_STATUS),
    beginMfaSetup: (currentPassword) => API.post(API_ENDPOINTS.AUTH_MFA_SETUP, { current_password: currentPassword }),
    confirmMfaSetup: (code) => API.post(API_ENDPOINTS.AUTH_MFA_CONFIRM, { code }),
    regenerateMfaRecoveryCodes: (code) => API.post(API_ENDPOINTS.AUTH_MFA_RECOVERY_CODES, { code }),
    disableMfa: (currentPassword, code) => API.post(
        API_ENDPOINTS.AUTH_MFA_DISABLE,
        { current_password: currentPassword, code }
    ),
    register: (data) => API.post(API_ENDPOINTS.AUTH_REGISTER, data),
    verifyEmail: (token) => API.post(API_ENDPOINTS.AUTH_VERIFY_EMAIL, { token }),
    resendEmailVerification: (email) => API.post(API_ENDPOINTS.AUTH_RESEND_EMAIL_VERIFICATION, { email }),
    logout: (refreshToken) => API.post(
        API_ENDPOINTS.AUTH_LOGOUT,
        refreshToken ? { refresh_token: refreshToken } : undefined
    ),
    refresh: (refreshToken) => API.post(
        API_ENDPOINTS.AUTH_REFRESH,
        refreshToken ? { refresh_token: refreshToken } : undefined
    ),
    me: () => API.get(API_ENDPOINTS.AUTH_ME),
    changePassword: (data) => API.post(API_ENDPOINTS.AUTH_CHANGE_PASSWORD, data),
    getSessions: () => API.get(API_ENDPOINTS.AUTH_SESSIONS),
    revokeSession: (id) => API.delete(API_ENDPOINTS.AUTH_SESSION_BY_ID(id)),
    revokeOtherSessions: () => API.post(API_ENDPOINTS.AUTH_SESSIONS_REVOKE_OTHERS),
};

/**
 * User APIs
 */
const UserAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.USERS, params),
    getById: (id) => API.get(API_ENDPOINTS.USER_BY_ID(id)),
    getProfile: () => API.get(API_ENDPOINTS.USER_PROFILE),
    create: (data) => API.post(API_ENDPOINTS.USERS, data),
    import: (data) => API.post(API_ENDPOINTS.USER_IMPORT, data),
    update: (id, data) => API.put(API_ENDPOINTS.USER_BY_ID(id), data),
    delete: (id) => API.delete(API_ENDPOINTS.USER_BY_ID(id)),
    resetPassword: (uuid, data) => API.post(API_ENDPOINTS.USER_RESET_PASSWORD(uuid), data),
    verifyEmail: (uuid) => API.post(API_ENDPOINTS.USER_VERIFY_EMAIL(uuid), {}),
};

/**
 * Role APIs
 */
const RoleAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.ROLES, params),
    getById: (id) => API.get(`${API_ENDPOINTS.ROLES}/${id}`),
    create: (data) => API.post(API_ENDPOINTS.ROLES, data),
    update: (id, data) => API.put(`${API_ENDPOINTS.ROLES}/${id}`, data),
    delete: (id) => API.delete(`${API_ENDPOINTS.ROLES}/${id}`),
    getPermissions: (id) => API.get(`${API_ENDPOINTS.ROLES}/${id}/permissions`),
    assignPermission: (id, permissionId) => API.post(`${API_ENDPOINTS.ROLES}/${id}/permissions`, { permission_id: permissionId }),
    removePermission: (id, permissionId) => API.delete(`${API_ENDPOINTS.ROLES}/${id}/permissions/${permissionId}`),
    getUsers: (id) => API.get(`${API_ENDPOINTS.ROLES}/${id}/users`),
};

/**
 * Institution APIs
 */
const InstitutionAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.INSTITUTIONS, params),
    getById: (id) => API.get(`${API_ENDPOINTS.INSTITUTIONS}/${id}`),
    create: (data) => API.post(API_ENDPOINTS.INSTITUTIONS, data),
    update: (id, data) => API.put(`${API_ENDPOINTS.INSTITUTIONS}/${id}`, data),
    delete: (id) => API.delete(`${API_ENDPOINTS.INSTITUTIONS}/${id}`),
    getStatistics: (id) => API.get(`${API_ENDPOINTS.INSTITUTIONS}/${id}/statistics`),
    updateStatus: (id, data) => API.put(`${API_ENDPOINTS.INSTITUTIONS}/${id}/status`, data),
    getUsers: (id, params) => API.get(`${API_ENDPOINTS.INSTITUTIONS}/${id}/users`, params),
    getActiveSubscription: (institutionId) => API.get(`/api/subscriptions/institution/${institutionId}/active`),
    getSubscriptionStatus: (institutionId) => API.get(`/api/subscriptions/check/${institutionId}`),
};

/**
 * Subscription APIs
 */
const SubscriptionAPI = {
    getAll: (params) => API.get('/api/subscriptions', params),
    getByInstitution: (institutionId, params = {}) => API.get('/api/subscriptions', { institution_id: institutionId, ...params }),
    getById: (id) => API.get(`/api/subscriptions/${id}`),
    getStatistics: () => API.get('/api/subscriptions/stats'),
    getPlans: () => API.get('/api/subscriptions/plans'),
    create: (data) => API.post('/api/subscriptions', data),
    update: (id, data) => API.put(`/api/subscriptions/${id}`, data),
    renew: (id, data) => API.post(`/api/subscriptions/${id}/renew`, data),
    cancel: (id) => API.delete(`/api/subscriptions/${id}`),
};

const DatabaseManagementAPI = {
    getStats: () => API.get(`${API_ENDPOINTS.DATABASE_MANAGEMENT}/stats`),
    getBackups: () => API.get(`${API_ENDPOINTS.DATABASE_MANAGEMENT}/backups`),
    createBackup: () => API.post(`${API_ENDPOINTS.DATABASE_MANAGEMENT}/backups`, {}),
    deleteBackup: (name) => API.delete(`${API_ENDPOINTS.DATABASE_MANAGEMENT}/backups/${encodeURIComponent(name)}`),
    restoreBackup: (name, confirmation) => API.post(
        `${API_ENDPOINTS.DATABASE_MANAGEMENT}/backups/${encodeURIComponent(name)}/restore`,
        { confirmation }
    ),
    restoreUpload: (formData) => API.upload(`${API_ENDPOINTS.DATABASE_MANAGEMENT}/restore-upload`, formData),
    maintenance: (operation, confirmation) => API.post(
        `${API_ENDPOINTS.DATABASE_MANAGEMENT}/maintenance`,
        { operation, confirmation }
    ),
    reset: (confirmation) => API.post(`${API_ENDPOINTS.DATABASE_MANAGEMENT}/reset`, { confirmation }),
    getSchedule: () => API.get(`${API_ENDPOINTS.DATABASE_MANAGEMENT}/schedule`),
    saveSchedule: (schedule) => API.put(`${API_ENDPOINTS.DATABASE_MANAGEMENT}/schedule`, schedule),
    deleteSchedule: () => API.delete(`${API_ENDPOINTS.DATABASE_MANAGEMENT}/schedule`),
    downloadBackup: (name) => API.download(
        `${API_ENDPOINTS.DATABASE_MANAGEMENT}/backups/${encodeURIComponent(name)}/download`,
        name
    ),
};

/**
 * Parent APIs
 */
const ParentAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.PARENTS, params),
    getById: (id) => API.get(API_ENDPOINTS.PARENT_BY_ID(id)),
    create: (data) => API.post(API_ENDPOINTS.PARENTS, data),
    update: (id, data) => API.put(API_ENDPOINTS.PARENT_BY_ID(id), data),
    delete: (id) => API.delete(API_ENDPOINTS.PARENT_BY_ID(id)),
    getStudents: (parentId) => API.get(API_ENDPOINTS.PARENT_STUDENTS(parentId)),
    linkStudent: (data) => API.post(API_ENDPOINTS.PARENT_STUDENT_REL, data),
    unlinkStudent: (relationshipId) => API.delete(API_ENDPOINTS.PARENT_STUDENT_REL_BY_ID(relationshipId)),
};

/**
 * Superadmin User APIs (special paths)
 */
const SuperAdminUserAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.SUPERADMIN_USERS, params),
    getById: (id) => API.get(API_ENDPOINTS.SUPERADMIN_USER_BY_ID(id)),
    create: (data) => API.post(API_ENDPOINTS.SUPERADMIN_USERS, data),
    update: (id, data) => API.put(API_ENDPOINTS.SUPERADMIN_USER_BY_ID(id), data),
    delete: (id) => API.delete(API_ENDPOINTS.SUPERADMIN_USER_BY_ID(id)),
    bulk: (data) => API.post(`${API_ENDPOINTS.SUPERADMIN_USERS}/bulk`, data),
    import: (data) => API.post(`${API_ENDPOINTS.SUPERADMIN_USERS}/import`, data),
    assignRoles: (id, data) => API.post(`${API_ENDPOINTS.SUPERADMIN_USERS}/${id}/roles`, data),
    verifyEmail: (uuid) => API.post(API_ENDPOINTS.SUPERADMIN_USER_VERIFY_EMAIL(uuid), {}),
};

/**
 * Course APIs
 */
const CourseAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.COURSES, params),
    getById: (id) => API.get(API_ENDPOINTS.COURSE_BY_ID(id)),
    getMyCourses: () => API.get(API_ENDPOINTS.MY_COURSES),
    create: (data) => API.post(API_ENDPOINTS.COURSES, data),
    update: (id, data) => API.put(API_ENDPOINTS.COURSE_BY_ID(id), data),
    delete: (id) => API.delete(API_ENDPOINTS.COURSE_BY_ID(id)),
};

/**
 * Program APIs
 */
const ProgramAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.PROGRAMS, params),
    getById: (id) => API.get(API_ENDPOINTS.PROGRAM_BY_ID(id)),
    create: (data) => API.post(API_ENDPOINTS.PROGRAMS, data),
    update: (id, data) => API.put(API_ENDPOINTS.PROGRAM_BY_ID(id), data),
    delete: (id) => API.delete(API_ENDPOINTS.PROGRAM_BY_ID(id)),
};

/**
 * Subject APIs
 */
const SubjectAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.SUBJECTS, params),
    getByUuid: (uuid) => API.get(API_ENDPOINTS.SUBJECT_BY_UUID(uuid)),
    create: (data) => API.post(API_ENDPOINTS.SUBJECTS, data),
    update: (uuid, data) => API.put(API_ENDPOINTS.SUBJECT_BY_UUID(uuid), data),
    delete: (uuid) => API.delete(API_ENDPOINTS.SUBJECT_BY_UUID(uuid)),
};

/**
 * Teacher APIs
 */
const TeacherAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.TEACHERS, params),
    getById: (uuid) => API.get(API_ENDPOINTS.TEACHER_BY_UUID(uuid)),
    getCourses: (uuid, params) => API.get(API_ENDPOINTS.TEACHER_COURSES(uuid), params),
    getSchedule: (uuid, params) => API.get(API_ENDPOINTS.TEACHER_SCHEDULE(uuid), params),
    getPerformance: (uuid, params) => API.get(API_ENDPOINTS.TEACHER_PERFORMANCE(uuid), params),
};

/**
 * Class APIs
 */
const ClassAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.CLASSES, params),
    getByUuid: (uuid) => API.get(API_ENDPOINTS.CLASS_BY_UUID(uuid)),
    getStudents: (uuid, params) => API.get(`/api/classes/${uuid}/students`, params),
    getSchedule: (uuid, params) => API.get(`/api/classes/${uuid}/schedule`, params),
    getClassSubjects: (uuid, params) => API.get(`/api/classes/${uuid}/class-subjects`, params),
    getPerformance: (uuid, params) => API.get(`/api/classes/${uuid}/performance`, params),
};

/**
 * Permission APIs
 */
const PermissionAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.PERMISSIONS, params),
    getById: (id) => API.get(API_ENDPOINTS.PERMISSION_BY_ID(id)),
    create: (data) => API.post(API_ENDPOINTS.PERMISSIONS, data),
    update: (id, data) => API.put(API_ENDPOINTS.PERMISSION_BY_ID(id), data),
    delete: (id) => API.delete(API_ENDPOINTS.PERMISSION_BY_ID(id)),
};

/**
 * System APIs
 */
const SystemAPI = {
    getSettings: () => API.get('/system/settings'),
    saveSettings: (data) => API.put('/system/settings', data),
    getSmsBalance: () => API.get('/system/sms-balance'),
    sendTestSms: (data) => API.post('/system/sms-test', data),
};

/**
 * Assignment APIs
 */
const AssignmentAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.ASSIGNMENTS, params),
    getMyAssignments: (params) => API.get(API_ENDPOINTS.ASSIGNMENTS_MY, params),
    getByCourse: (courseId) => API.get(API_ENDPOINTS.ASSIGNMENTS_BY_COURSE(courseId)),
    getById: (id) => API.get(API_ENDPOINTS.ASSIGNMENT_BY_ID(id)),
    submit: (id, data) => API.post(API_ENDPOINTS.ASSIGNMENT_SUBMIT(id), data),
    getSubmissions: (id) => API.get(API_ENDPOINTS.ASSIGNMENT_SUBMISSIONS(id)),
    create: (data) => API.post(API_ENDPOINTS.ASSIGNMENTS, data),
    update: (id, data) => API.put(API_ENDPOINTS.ASSIGNMENT_BY_ID(id), data),
    delete: (id) => API.delete(API_ENDPOINTS.ASSIGNMENT_BY_ID(id)),
};

/**
 * Parent Assignment APIs
 */
const ParentAssignmentAPI = {
    getAssignments: (params) => API.get(API_ENDPOINTS.PARENT_ASSIGNMENTS, params),
};

/**
 * Assessment APIs
 */
const AssessmentAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.ASSESSMENTS, params),
    getById: (id) => API.get(API_ENDPOINTS.ASSESSMENT_BY_ID(id)),
    create: (data) => API.post(API_ENDPOINTS.ASSESSMENTS, data),
    update: (id, data) => API.put(API_ENDPOINTS.ASSESSMENT_BY_ID(id), data),
    delete: (id) => API.delete(API_ENDPOINTS.ASSESSMENT_BY_ID(id)),
    submit: (id, data) => API.post(API_ENDPOINTS.ASSESSMENT_SUBMIT(id), data),
    getSubmissions: (id) => API.get(API_ENDPOINTS.ASSESSMENT_SUBMISSIONS(id)),
};

/**
 * Quiz APIs
 */
const QuizAPI = {
    getByCourse: (courseId) => API.get(API_ENDPOINTS.COURSE_QUIZZES(courseId)),
    getById: (id) => API.get(API_ENDPOINTS.QUIZ_BY_ID(id)),
    getShares: (id) => API.get(API_ENDPOINTS.QUIZ_SHARES(id)),
    saveShares: (id, data) => API.put(API_ENDPOINTS.QUIZ_SHARES(id), data),
    getResults: (id) => API.get(API_ENDPOINTS.QUIZ_RESULTS(id)),
    start: (id) => API.post(API_ENDPOINTS.QUIZ_START(id), {}),
    submit: (submissionId, data) => API.post(API_ENDPOINTS.QUIZ_SUBMISSION_SUBMIT(submissionId), data),
    getSubmissionById: (submissionId) => API.get(API_ENDPOINTS.QUIZ_SUBMISSION_BY_ID(submissionId)),
    getSubmissionQuestions: (submissionId) => API.get(API_ENDPOINTS.QUIZ_SUBMISSION_QUESTIONS(submissionId)),
    getSubmissionPolicy: (submissionId) => API.get(API_ENDPOINTS.QUIZ_SUBMISSION_POLICY(submissionId)),
    recordProgress: (submissionId, data) => API.post(API_ENDPOINTS.QUIZ_SUBMISSION_PROGRESS(submissionId), data),
    advancePage: (submissionId, pageEnd) => API.post(API_ENDPOINTS.QUIZ_SUBMISSION_PAGE(submissionId), { page_end: pageEnd }),
    getMyAttempts: (id) => API.get(API_ENDPOINTS.QUIZ_MY_ATTEMPTS(id)),
    create: (data) => API.post(API_ENDPOINTS.QUIZZES, data),
    update: (id, data) => API.put(API_ENDPOINTS.QUIZ_BY_ID(id), data),
    delete: (id) => API.delete(API_ENDPOINTS.QUIZ_BY_ID(id)),
    getQuestions: (id) => API.get(API_ENDPOINTS.QUIZ_QUESTIONS(id)),
    addQuestion: (id, data) => API.post(API_ENDPOINTS.QUIZ_QUESTIONS(id), data),
    linkExistingQuestion: (id, questionId) => API.post(API_ENDPOINTS.QUIZ_QUESTION_LINK(id), { question_id: questionId }),
    importQuestions: (id, formData) => API.upload(API_ENDPOINTS.QUIZ_QUESTION_IMPORT(id), formData),
    exportQuestions: (id) => API.download(
        API_ENDPOINTS.QUIZ_QUESTION_EXPORT(id),
        `quiz-${id}-questions.csv`
    ),
    downloadImportTemplate: (id) => API.download(
        API_ENDPOINTS.QUIZ_QUESTION_IMPORT_TEMPLATE(id),
        `quiz-${id}-questions-import-template.csv`
    ),
    updateQuestion: (id, data, quizId) => API.put(
        API_ENDPOINTS.QUIZ_QUESTION_BY_ID(id) + (quizId ? `?quiz_id=${encodeURIComponent(quizId)}` : ''),
        data
    ),
    deleteQuestion: (id, quizId) => API.delete(
        API_ENDPOINTS.QUIZ_QUESTION_BY_ID(id) + (quizId ? `?quiz_id=${encodeURIComponent(quizId)}` : '')
    ),
};

/**
 * Question bank APIs (Phase 1C)
 */
const QuestionBankAPI = {
    getQuestions: (params) => API.get(API_ENDPOINTS.QUESTION_BANK_QUESTIONS, params),
    importQuestions: (formData) => API.upload(API_ENDPOINTS.QUESTION_BANK_QUESTION_IMPORT, formData),
    exportQuestions: (params) => {
        const query = new URLSearchParams();
        Object.keys(params || {}).forEach(function (key) {
            const value = params[key];
            if (value !== null && value !== undefined && value !== '') query.set(key, value);
        });
        const suffix = query.toString();
        return API.download(
            API_ENDPOINTS.QUESTION_BANK_QUESTION_EXPORT + (suffix ? '?' + suffix : ''),
            'question-bank-questions.csv'
        );
    },
    downloadImportTemplate: () => API.download(
        API_ENDPOINTS.QUESTION_BANK_QUESTION_IMPORT_TEMPLATE,
        'question-bank-questions-import-template.csv'
    ),
    createQuestion: (data) => API.post(API_ENDPOINTS.QUESTION_BANK_QUESTIONS, data),
    getQuestion: (id) => API.get(API_ENDPOINTS.QUESTION_BANK_QUESTION(id)),
    updateQuestion: (id, data) => API.put(API_ENDPOINTS.QUESTION_BANK_QUESTION(id), data),
    archive: (id, isArchived) => API.post(API_ENDPOINTS.QUESTION_BANK_ARCHIVE(id), { is_archived: isArchived }),
    getCategories: () => API.get(API_ENDPOINTS.QUESTION_BANK_CATEGORIES),
    createCategory: (data) => API.post(API_ENDPOINTS.QUESTION_BANK_CATEGORIES, data),
    updateCategory: (id, data) => API.put(API_ENDPOINTS.QUESTION_BANK_CATEGORY(id), data),
    deleteCategory: (id) => API.delete(API_ENDPOINTS.QUESTION_BANK_CATEGORY(id)),
    getTopics: (subjectId) => API.get(
        API_ENDPOINTS.QUESTION_BANK_TOPICS,
        subjectId ? { subject_id: subjectId } : undefined
    ),
    createTopic: (data) => API.post(API_ENDPOINTS.QUESTION_BANK_TOPICS, data),
    updateTopic: (id, data) => API.put(API_ENDPOINTS.QUESTION_BANK_TOPIC(id), data),
    deleteTopic: (id) => API.delete(API_ENDPOINTS.QUESTION_BANK_TOPIC(id)),
};

/**
 * Assessment Category APIs
 */
const AssessmentCategoryAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.ASSESSMENT_CATEGORIES, params),
    getById: (id) => API.get(API_ENDPOINTS.ASSESSMENT_CATEGORY_BY_ID(id)),
    create: (data) => API.post(API_ENDPOINTS.ASSESSMENT_CATEGORIES, data),
    update: (id, data) => API.put(API_ENDPOINTS.ASSESSMENT_CATEGORY_BY_ID(id), data),
    delete: (id) => API.delete(API_ENDPOINTS.ASSESSMENT_CATEGORY_BY_ID(id)),
};

/**
 * Grade APIs
 */
const GradeAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.GRADES, params),
    getStudentGrades: (studentId) => API.get(API_ENDPOINTS.STUDENT_GRADES(studentId)),
    getFinalScore: (courseId, studentId, params) => API.get(API_ENDPOINTS.COURSE_STUDENT_FINAL_SCORE(courseId, studentId), params),
    create: (data) => API.post(API_ENDPOINTS.GRADES, data),
    update: (id, data) => API.put(`${API_ENDPOINTS.GRADES}/${id}`, data),
};

/**
 * Grade Category APIs
 */
const GradeCategoryAPI = {
    getAll: () => API.get(API_ENDPOINTS.GRADE_CATEGORIES),
    getById: (id) => API.get(API_ENDPOINTS.GRADE_CATEGORY_BY_ID(id)),
    create: (data) => API.post(API_ENDPOINTS.GRADE_CATEGORIES, data),
    update: (id, data) => API.put(API_ENDPOINTS.GRADE_CATEGORY_BY_ID(id), data),
    delete: (id) => API.delete(API_ENDPOINTS.GRADE_CATEGORY_BY_ID(id)),
};

/**
 * Grade Scale APIs
 */
const GradeScaleAPI = {
    getAll: () => API.get(API_ENDPOINTS.GRADE_SCALES),
    getById: (id) => API.get(API_ENDPOINTS.GRADE_SCALE_BY_ID(id)),
    create: (data) => API.post(API_ENDPOINTS.GRADE_SCALES, data),
    update: (id, data) => API.put(API_ENDPOINTS.GRADE_SCALE_BY_ID(id), data),
    delete: (id) => API.delete(API_ENDPOINTS.GRADE_SCALE_BY_ID(id)),
};

/**
 * Grade Report APIs
 */
const GradeReportAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.GRADE_REPORTS, params),
    getById: (uuid) => API.get(API_ENDPOINTS.GRADE_REPORT_BY_UUID(uuid)),
    getStatistics: (params) => API.get(API_ENDPOINTS.GRADE_REPORTS_STATS, params),
    getClassReports: (classId, params) => API.get(API_ENDPOINTS.GRADE_REPORTS_CLASS(classId), params),
    getReportCard: (studentId, params) => API.get(API_ENDPOINTS.GRADE_REPORTS_STUDENT_REPORT_CARD(studentId), params),
    getTranscript: (studentId, params) => API.get(API_ENDPOINTS.GRADE_REPORTS_STUDENT_TRANSCRIPT(studentId), params),
    generate: (data) => API.post(API_ENDPOINTS.GRADE_REPORTS_GENERATE, data),
    bulkGenerate: (data) => API.post(API_ENDPOINTS.GRADE_REPORTS_BULK_GENERATE, data),
    publish: (uuid, published) => API.put(API_ENDPOINTS.GRADE_REPORTS_PUBLISH(uuid), { published }),
};

/**
 * Report Schedule APIs
 */
const ReportScheduleAPI = {
    getTypes: () => API.get(API_ENDPOINTS.REPORT_SCHEDULE_TYPES),
    getAll: () => API.get(API_ENDPOINTS.REPORT_SCHEDULES),
    create: (data) => API.post(API_ENDPOINTS.REPORT_SCHEDULES, data),
    updateStatus: (id, isActive) => API.put(API_ENDPOINTS.REPORT_SCHEDULE_STATUS(id), {
        is_active: isActive ? 1 : 0,
    }),
    delete: (id) => API.delete(API_ENDPOINTS.REPORT_SCHEDULE_BY_ID(id)),
};

/**
 * Submissions APIs
 */
const SubmissionsAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.SUBMISSIONS, params),
    getById: (id) => API.get(API_ENDPOINTS.SUBMISSION_BY_ID(id)),
    gradeSubmission: (submissionId, payload) => API.put(API_ENDPOINTS.ASSIGNMENT_SUBMISSION_GRADE(submissionId), payload),
    saveFeedback: (submissionId, feedback) => API.post(API_ENDPOINTS.SUBMISSION_FEEDBACK(submissionId), { feedback }),
    downloadSubmission: (submissionId) => fetch(API_ENDPOINTS.SUBMISSION_DOWNLOAD(submissionId), {
        method: 'GET',
        headers: { 'Authorization': `Bearer ${Auth.getToken()}` }
    }).then(r => r.ok ? r.blob() : Promise.reject(new Error(`Download failed: ${r.status}`))),
    
    // Assignment submissions (bulk operations)
    getAssignmentSubmissions: (assignmentId) => API.get(API_ENDPOINTS.ASSIGNMENT_SUBMISSIONS(assignmentId)),
    getSubmissionsAnalytics: (assignmentId) => API.get(API_ENDPOINTS.ASSIGNMENT_SUBMISSIONS_ANALYTICS(assignmentId)),
    publishGrades: (assignmentId) => API.post(API_ENDPOINTS.ASSIGNMENT_SUBMISSIONS_PUBLISH(assignmentId), {
        published_at: new Date().toISOString(),
    }),
    downloadAllSubmissions: async (assignmentId) => {
        try {
            return await API.get(API_ENDPOINTS.ASSIGNMENT_SUBMISSIONS_DOWNLOAD_ALL(assignmentId));
        } catch (error) {
            const message = error?.message || 'Download failed';
            return Promise.reject(new Error(message));
        }
    },
    bulkGradeSubmissions: (assignmentId, updates) => API.post(API_ENDPOINTS.ASSIGNMENT_SUBMISSIONS_BULK_GRADE(assignmentId), { updates }),
    exportGradesAsCSV: (assignmentId) => fetch(API_ENDPOINTS.ASSIGNMENT_SUBMISSIONS_EXPORT_GRADES(assignmentId), {
        method: 'GET',
        headers: { 'Authorization': `Bearer ${Auth.getToken()}` }
    }).then(r => r.ok ? r.blob() : Promise.reject(new Error(`Export failed: ${r.status}`))),
};

/**
 * Attendance APIs
 */
const AttendanceAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.ATTENDANCE, params),
    getStudentAttendance: (studentId) => API.get(API_ENDPOINTS.STUDENT_ATTENDANCE(studentId)),
    create: (data) => API.post(API_ENDPOINTS.ATTENDANCE, data),
    getSummary: (params) => API.get('/api/attendance/summary', params),
    getByCourse: (courseId, params) => API.get(`/api/courses/${courseId}/attendance`, params),
    bulkCreate: (data) => API.post('/api/attendance/bulk', data),
    updateById: (attendanceId, data) => API.put(`/api/attendance/${attendanceId}`, data),
};

/**
 * Course content APIs (sections/materials/progress)
 */
const CourseContentAPI = {
    getSections: (courseId) => API.get(`/api/courses/${courseId}/sections`),
    createSection: (courseId, data) => API.post(`/api/courses/${courseId}/sections`, data),
    updateSection: (courseId, sectionId, data) => API.put(`/api/courses/${courseId}/sections/${sectionId}`, data),
    deleteSection: (courseId, sectionId) => API.delete(`/api/courses/${courseId}/sections/${sectionId}`),
    getMaterials: (courseId) => API.get(`/api/courses/${courseId}/materials`),
    createMaterial: (courseId, data) => API.post(`/api/courses/${courseId}/materials`, data),
    prepareMaterialPreview: (courseId, materialId) => API.post(`/api/courses/${courseId}/materials/${materialId}/preview`),
    updateMaterial: (courseId, materialId, data) => API.put(`/api/courses/${courseId}/materials/${materialId}`, data),
    deleteMaterial: (courseId, materialId) => API.delete(`/api/courses/${courseId}/materials/${materialId}`),
    getRequiredProgress: (courseId) => API.get(`/api/courses/${courseId}/materials/required-progress`),
    markMaterialComplete: (courseId, materialId, data) => API.post(`/api/courses/${courseId}/materials/${materialId}/complete`, data),
};

/**
 * Timetable APIs
 */
const ClassScheduleAPI = {
    getByClass: (classUuid) => API.get(`/api/classes/${classUuid}/schedule`),
    getByCourse: (courseId) => API.get(`/api/class-subjects/${courseId}/schedules`),
    createForCourse: (courseId, data) => API.post(`/api/class-subjects/${courseId}/schedules`, data),
    updateForCourse: (courseId, scheduleId, data) => API.put(`/api/class-subjects/${courseId}/schedules/${scheduleId}`, data),
    deleteForCourse: (courseId, scheduleId) => API.delete(`/api/class-subjects/${courseId}/schedules/${scheduleId}`),
};

const InstitutionTimetableAPI = {
    getPeriodSlots: (institutionKey) => API.get(`/api/institutions/${encodeURIComponent(institutionKey)}/timetable-period-slots`),
    updatePeriodSlots: (institutionKey, data) => API.put(`/api/institutions/${encodeURIComponent(institutionKey)}/timetable-period-slots`, data),
    getPublishState: (institutionKey) => API.get(`/api/institutions/${encodeURIComponent(institutionKey)}/timetable-publish-state`),
    updatePublishState: (institutionKey, data) => API.put(`/api/institutions/${encodeURIComponent(institutionKey)}/timetable-publish-state`, data),
};

/**
 * Student relation APIs
 */
const StudentRelationAPI = {
    getParents: (studentId) => API.get(`/api/students/${studentId}/parents`),
    getCourseStudents: (courseId) => API.get(`/api/courses/${courseId}/students`),
    getClassStudents: (classUuid) => API.get(`/api/classes/${classUuid}/students`),
};

const GradeLevelAPI = {
    getAll: (params) => API.get('/api/grade-levels', params),
    getActiveGradeLevels: (params) => API.get('/api/grade-levels/active', params),
};

/**
 * Dashboard APIs
 */
const DashboardAPI = {
    getSuperAdminStats: () => API.get(API_ENDPOINTS.SUPER_ADMIN_STATS),
    getAdminStats: (params) => API.get(API_ENDPOINTS.ADMIN_STATS, params),
    getTeacherStats: () => API.get(API_ENDPOINTS.TEACHER_STATS),
    getStudentStats: () => API.get(API_ENDPOINTS.STUDENT_STATS),
    getParentStats: () => API.get(API_ENDPOINTS.PARENT_STATS),
};

/**
 * Message APIs
 */
const MessageAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.MESSAGES, params),
    getInbox: (params) => API.get(API_ENDPOINTS.MESSAGES_INBOX, params),
    getSent: (params) => API.get(API_ENDPOINTS.MESSAGES_SENT, params),
    getUnreadCount: () => API.get(API_ENDPOINTS.MESSAGES_UNREAD_COUNT),
    getConversation: (userId) => API.get(API_ENDPOINTS.MESSAGE_CONVERSATION(userId)),
    getByUuid: (uuid) => API.get(API_ENDPOINTS.MESSAGE_BY_UUID(uuid)),
    markAsRead: (uuid) => API.put(API_ENDPOINTS.MESSAGE_MARK_READ(uuid)),
    delete: (uuid) => API.delete(API_ENDPOINTS.MESSAGE_DELETE(uuid)),
    send: (data) => API.post(API_ENDPOINTS.MESSAGES, data),
};

/**
 * Chat Room APIs
 */
const ChatAPI = {
    getRooms: (params) => API.get(API_ENDPOINTS.CHAT_ROOMS, params),
    getRoom: (uuid) => API.get(API_ENDPOINTS.CHAT_ROOM_BY_UUID(uuid)),
    updateRoom: (uuid, data) => API.put(API_ENDPOINTS.CHAT_ROOM_BY_UUID(uuid), data),
    createRoom: (data) => API.post(API_ENDPOINTS.CHAT_ROOMS, data),
    addMembers: (uuid, data) => API.post(API_ENDPOINTS.CHAT_ROOM_MEMBERS(uuid), data),
    removeMember: (uuid, userId) => API.delete(API_ENDPOINTS.CHAT_ROOM_MEMBER_BY_USER(uuid, userId)),
    getMessages: (uuid, params) => API.get(API_ENDPOINTS.CHAT_ROOM_MESSAGES(uuid), params),
    sendMessage: (uuid, data) => API.post(API_ENDPOINTS.CHAT_ROOM_MESSAGES(uuid), data),
    editMessage: (uuid, data) => API.put(API_ENDPOINTS.CHAT_MESSAGE_EDIT(uuid), data),
    replyToMessage: (uuid, data) => API.post(API_ENDPOINTS.CHAT_MESSAGE_REPLY(uuid), data),
    forwardMessage: (uuid, data) => API.post(API_ENDPOINTS.CHAT_MESSAGE_FORWARD(uuid), data),
    markAsRead: (uuid) => API.put(API_ENDPOINTS.CHAT_MESSAGE_MARK_READ(uuid)),
    deleteMessage: (uuid) => API.delete(API_ENDPOINTS.CHAT_MESSAGE_DELETE(uuid)),
    getUnreadMessages: (params) => API.get('/api/chat/unread-messages', params),
    reportRoom: (uuid, data) => API.post(`/api/chat/rooms/${uuid}/report`, data || {}),
    blockRoom: (uuid, data) => API.put(`/api/chat/rooms/${uuid}/block`, data || {}),
    blockMessage: (uuid, data) => API.put(`/api/chat/messages/${uuid}/block`, data || {}),
};

/**
 * Notification APIs
 */
const NotificationAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.NOTIFICATIONS, params),
    getSummary: () => API.get(API_ENDPOINTS.NOTIFICATION_SUMMARY),
    getPreferences: () => API.get(API_ENDPOINTS.NOTIFICATION_PREFERENCES),
    updatePreferences: (data) => API.put(API_ENDPOINTS.NOTIFICATION_PREFERENCES, data),
    getById: (id) => API.get(API_ENDPOINTS.NOTIFICATION_BY_ID(id)),
    markAsRead: (id) => API.put(API_ENDPOINTS.NOTIFICATION_MARK_READ(id)),
    markAllAsRead: () => API.put(API_ENDPOINTS.NOTIFICATION_MARK_ALL_READ),
    deleteById: (id) => API.delete(`/api/notifications/${id}`),
    deleteAllRead: () => API.delete(API_ENDPOINTS.NOTIFICATION_DELETE_READ),
};

/**
 * Announcement APIs
 */
const AnnouncementAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.ANNOUNCEMENTS, params),
    getById: (uuid) => API.get(`${API_ENDPOINTS.ANNOUNCEMENTS}/${uuid}`),
    create: (data) => API.post(API_ENDPOINTS.ANNOUNCEMENTS, data),
    markAsRead: (uuid) => API.post(`${API_ENDPOINTS.ANNOUNCEMENTS}/${uuid}/read`),
    update: (uuid, data) => API.put(`${API_ENDPOINTS.ANNOUNCEMENTS}/${uuid}`, data),
    delete: (uuid) => API.delete(`${API_ENDPOINTS.ANNOUNCEMENTS}/${uuid}`),
    uploadAttachment: (uuid, formData) => API.upload(`${API_ENDPOINTS.ANNOUNCEMENTS}/${uuid}/attachments`, formData),
};

/**
 * Academic Year APIs
 */
const AcademicYearAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.ACADEMIC_YEARS, params),
    getCurrent: () => API.get(API_ENDPOINTS.ACADEMIC_YEAR_CURRENT),
    getById: (id) => API.get(`${API_ENDPOINTS.ACADEMIC_YEARS}/${id}`),
    create: (data) => API.post(API_ENDPOINTS.ACADEMIC_YEARS, data),
    update: (id, data) => API.put(`${API_ENDPOINTS.ACADEMIC_YEARS}/${id}`, data),
    delete: (id) => API.delete(`${API_ENDPOINTS.ACADEMIC_YEARS}/${id}`),
};

/**
 * Semester APIs
 */
const SemesterAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.SEMESTERS, params),
    getCurrent: () => API.get(API_ENDPOINTS.SEMESTER_CURRENT),
    getById: (id) => API.get(`${API_ENDPOINTS.SEMESTERS}/${id}`),
    create: (data) => API.post(API_ENDPOINTS.SEMESTERS, data),
    update: (id, data) => API.put(`${API_ENDPOINTS.SEMESTERS}/${id}`, data),
    delete: (id) => API.delete(`${API_ENDPOINTS.SEMESTERS}/${id}`),
};

/**
 * File APIs
 */
const FileAPI = {
    upload: (formData) => API.upload(API_ENDPOINTS.FILE_UPLOAD, formData),
};

/**
 * Superadmin Activity APIs
 */
const SuperadminActivityAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.SUPERADMIN_ACTIVITY, params),
    getById: (id) => API.get(API_ENDPOINTS.SUPERADMIN_ACTIVITY_BY_ID(id)),
    getRecent: (params) => API.get(API_ENDPOINTS.SUPERADMIN_ACTIVITY_RECENT, params),
    getStats: () => API.get(API_ENDPOINTS.SUPERADMIN_ACTIVITY_STATS),
    getByType: (type, params) => API.get(API_ENDPOINTS.SUPERADMIN_ACTIVITY_BY_TYPE(type), params),
    getBySeverity: (severity, params) => API.get(API_ENDPOINTS.SUPERADMIN_ACTIVITY_BY_SEVERITY(severity), params),
    getByPerformer: (userId, params) => API.get(API_ENDPOINTS.SUPERADMIN_ACTIVITY_BY_PERFORMER(userId), params),
    log: (data) => API.post(API_ENDPOINTS.SUPERADMIN_ACTIVITY, data),
    cleanup: (params) => API.delete(API_ENDPOINTS.SUPERADMIN_ACTIVITY_CLEANUP + (params ? '?' + new URLSearchParams(params).toString() : '')),
};

/**
 * Admin Activity APIs
 */
const AdminActivityAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.ADMIN_ACTIVITY, params),
    getById: (id) => API.get(API_ENDPOINTS.ADMIN_ACTIVITY_BY_ID(id)),
    getRecent: (params) => API.get(API_ENDPOINTS.ADMIN_ACTIVITY_RECENT, params),
    getStats: () => API.get(API_ENDPOINTS.ADMIN_ACTIVITY_STATS),
    getByType: (type, params) => API.get(API_ENDPOINTS.ADMIN_ACTIVITY_BY_TYPE(type), params),
    getBySeverity: (severity, params) => API.get(API_ENDPOINTS.ADMIN_ACTIVITY_BY_SEVERITY(severity), params),
    getByPerformer: (userId, params) => API.get(API_ENDPOINTS.ADMIN_ACTIVITY_BY_PERFORMER(userId), params),
    log: (data) => API.post(API_ENDPOINTS.ADMIN_ACTIVITY, data),
    cleanup: (params) => API.delete(API_ENDPOINTS.ADMIN_ACTIVITY_CLEANUP + (params ? '?' + new URLSearchParams(params).toString() : '')),
};

/**
 * Teacher Activity APIs
 */
const TeacherActivityAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.TEACHER_ACTIVITY, params),
    getById: (id) => API.get(API_ENDPOINTS.TEACHER_ACTIVITY_BY_ID(id)),
    getRecent: (params) => API.get(API_ENDPOINTS.TEACHER_ACTIVITY_RECENT, params),
    getStats: () => API.get(API_ENDPOINTS.TEACHER_ACTIVITY_STATS),
    getByType: (type, params) => API.get(API_ENDPOINTS.TEACHER_ACTIVITY_BY_TYPE(type), params),
    getBySeverity: (severity, params) => API.get(API_ENDPOINTS.TEACHER_ACTIVITY_BY_SEVERITY(severity), params),
    getByPerformer: (userId, params) => API.get(API_ENDPOINTS.TEACHER_ACTIVITY_BY_PERFORMER(userId), params),
    log: (data) => API.post(API_ENDPOINTS.TEACHER_ACTIVITY, data),
    cleanup: (params) => API.delete(API_ENDPOINTS.TEACHER_ACTIVITY_CLEANUP + (params ? '?' + new URLSearchParams(params).toString() : '')),
};

/**
 * Student Activity APIs
 */
const StudentActivityAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.STUDENT_ACTIVITY, params),
    getById: (id) => API.get(API_ENDPOINTS.STUDENT_ACTIVITY_BY_ID(id)),
    getRecent: (params) => API.get(API_ENDPOINTS.STUDENT_ACTIVITY_RECENT, params),
    getStats: () => API.get(API_ENDPOINTS.STUDENT_ACTIVITY_STATS),
    getByType: (type, params) => API.get(API_ENDPOINTS.STUDENT_ACTIVITY_BY_TYPE(type), params),
    getBySeverity: (severity, params) => API.get(API_ENDPOINTS.STUDENT_ACTIVITY_BY_SEVERITY(severity), params),
    getByPerformer: (userId, params) => API.get(API_ENDPOINTS.STUDENT_ACTIVITY_BY_PERFORMER(userId), params),
    log: (data) => API.post(API_ENDPOINTS.STUDENT_ACTIVITY, data),
    cleanup: (params) => API.delete(API_ENDPOINTS.STUDENT_ACTIVITY_CLEANUP + (params ? '?' + new URLSearchParams(params).toString() : '')),
};

/**
 * Parent Activity APIs
 */
const ParentActivityAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.PARENT_ACTIVITY, params),
    getById: (id) => API.get(API_ENDPOINTS.PARENT_ACTIVITY_BY_ID(id)),
    getRecent: (params) => API.get(API_ENDPOINTS.PARENT_ACTIVITY_RECENT, params),
    getStats: () => API.get(API_ENDPOINTS.PARENT_ACTIVITY_STATS),
    getByType: (type, params) => API.get(API_ENDPOINTS.PARENT_ACTIVITY_BY_TYPE(type), params),
    getBySeverity: (severity, params) => API.get(API_ENDPOINTS.PARENT_ACTIVITY_BY_SEVERITY(severity), params),
    getByPerformer: (userId, params) => API.get(API_ENDPOINTS.PARENT_ACTIVITY_BY_PERFORMER(userId), params),
    log: (data) => API.post(API_ENDPOINTS.PARENT_ACTIVITY, data),
    cleanup: (params) => API.delete(API_ENDPOINTS.PARENT_ACTIVITY_CLEANUP + (params ? '?' + new URLSearchParams(params).toString() : '')),
};

/**
 * Event / Calendar APIs
 */
const EventAPI = {
    getAll: (params) => API.get(API_ENDPOINTS.EVENTS, params),
    getById: (uuid) => API.get(API_ENDPOINTS.EVENT_BY_UUID(uuid)),
    getUpcoming: (params) => API.get(API_ENDPOINTS.EVENTS_UPCOMING, params),
    getCalendar: (params) => API.get(API_ENDPOINTS.EVENTS_CALENDAR, params),
    getAcademicCalendar: (params) => API.get(API_ENDPOINTS.EVENTS_ACADEMIC_CALENDAR, params),
    getByType: (type, params) => API.get(API_ENDPOINTS.EVENTS_BY_TYPE(type), params),
    create: (data) => API.post(API_ENDPOINTS.EVENTS, data),
    update: (uuid, data) => API.put(API_ENDPOINTS.EVENT_BY_UUID(uuid), data),
    delete: (uuid) => API.delete(API_ENDPOINTS.EVENT_BY_UUID(uuid)),
};

/**
 * Teacher Assessment APIs
 */
const TeacherAssessmentAPI = {
    getCategories: () => API.get(API_ENDPOINTS.TEACHER_ASSESSMENT_CATEGORIES),
    getClassesSubjects: () => API.get(API_ENDPOINTS.TEACHER_CLASSES_SUBJECTS),
    getStudents: (params) => API.get(API_ENDPOINTS.TEACHER_STUDENTS, params),
    getExistingAssessments: (params) => API.get(API_ENDPOINTS.TEACHER_EXISTING_ASSESSMENTS, params),
    importAssessments: (data) => API.post(API_ENDPOINTS.TEACHER_IMPORT_ASSESSMENTS, data),
    exportAssessments: (params) => API.download(
        API_ENDPOINTS.TEACHER_EXPORT_ASSESSMENTS + (params ? ('?' + new URLSearchParams(params).toString()) : ''),
        params && params.format === 'csv' ? 'teacher-assessments.csv' : 'teacher-assessments-export.dat'
    ),
    getAssignmentsAndQuizzes: (params) => API.get(API_ENDPOINTS.TEACHER_ASSIGNMENTS_QUIZZES, params),
    saveAssessments: (data) => API.post(API_ENDPOINTS.TEACHER_SAVE_ASSESSMENTS, data),
    publishAssessments: (data) => API.post(API_ENDPOINTS.TEACHER_PUBLISH_ASSESSMENTS, data),
    submitAssessmentsForApproval: (data) => API.post(API_ENDPOINTS.TEACHER_SUBMIT_FOR_APPROVAL_ASSESSMENTS, data),
    approveAssessments: (data) => API.post(API_ENDPOINTS.TEACHER_APPROVE_ASSESSMENTS, data),
};
