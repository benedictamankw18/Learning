// fixerMarker: 2026-11-30 institution-settings-double-init
/**
 * Institution Settings Controller
 * Handles loading, editing, and saving institution settings
 */

const InstitutionSettings = (() => {
    // State
    const state = {
        institutionUUID: null,
        initialSettings: {},
        currentSettings: {},
        dirtyFields: new Set(),
        isLoading: false,
        isSaving: false,
        errors: {}
    };

    // DOM Elements
    const elements = {
        form: null,
        tabButtons: [],
        tabContents: [],
        successAlert: null,
        errorAlert: null,
        errorAlertMessage: null,
        unsavedIndicator: null,
        saveBtn: null,
        saveBtnFooter: null,
        fileInputs: {}
    };

    /**
     * Initialize the page
     */
    async function init() {
        // Cache DOM elements first so we can detect repeated initialization
        // against the same page instance.
        cacheElements();

        if (!elements.form || elements.form.dataset.institutionSettingsBound === '1') {
            return;
        }

        console.log('Initializing Institution Settings page');
        
        // Setup event listeners
        setupEventListeners();
        
        // Get institution UUID from authenticated user or fallback storage
        let session = window.S || {};
        try {
            const user = (typeof Auth !== 'undefined' && Auth.getUser) ? Auth.getUser() : null;
            if (user) {
                // support both `institution_uuid` and `institution_id` shapes
                state.institutionUUID = user.institution_uuid || user.institution_id || session.institutionUUID || localStorage.getItem('institutionUUID');
            } else {
                state.institutionUUID = session.institutionUUID || localStorage.getItem('institutionUUID');
            }
        } catch (e) {
            state.institutionUUID = session.institutionUUID || localStorage.getItem('institutionUUID');
        }
        
        if (!state.institutionUUID) {
            showError('Unable to load institution. Please refresh the page.');
            return;
        }

        // Load settings from API
        await loadSettings();
    }

    /**
     * Cache DOM elements for faster access
     */
    function cacheElements() {
        elements.form = document.getElementById('institutionSettingsForm');
        elements.successAlert = document.getElementById('successAlert');
        elements.errorAlert = document.getElementById('errorAlert');
        elements.errorAlertMessage = document.getElementById('errorAlertMessage');
        elements.unsavedIndicator = document.getElementById('unsavedIndicator');
        elements.saveBtn = document.getElementById('saveSettingsBtn');
        elements.saveBtnFooter = document.getElementById('saveSettingsBtnFooter');

        // Tab buttons and contents
        elements.tabButtons = Array.from(document.querySelectorAll('.tab-button'));
        elements.tabContents = Array.from(document.querySelectorAll('.tab-content'));

        // File inputs
        elements.fileInputs = {
            logo: document.getElementById('logoUpload'),
            banner: document.getElementById('bannerUpload')
        };
    }

    /**
     * Setup event listeners
     */
    function setupEventListeners() {
        if (!elements.form) return;

        // Tab navigation
        elements.tabButtons.forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                switchTab(btn.dataset.tab);
            });
        });

        // Form field changes
        document.querySelectorAll('input, select, textarea').forEach(field => {
            field.addEventListener('change', () => {
                markFieldDirty(field.name);
            });
            field.addEventListener('input', () => {
                markFieldDirty(field.name);
            });
        });

        // Save buttons
        elements.saveBtn.addEventListener('click', (e) => {
            e.preventDefault();
            saveSettings();
        });
        elements.saveBtnFooter.addEventListener('click', (e) => {
            e.preventDefault();
            saveSettings();
        });

        // File upload handlers
        elements.fileInputs.logo.addEventListener('change', handleLogoUpload);
        elements.fileInputs.banner.addEventListener('change', handleBannerUpload);

        // fixerMarker: 2026-12-15 school-email-domain-default-password
        // Reveal/hide the stored default user password without ever printing it
        // into the page markup.
        const passwordToggle = document.getElementById('toggleDefaultUserPassword');
        const passwordField = document.getElementById('defaultUserPassword');
        if (passwordToggle && passwordField) {
            passwordToggle.addEventListener('click', () => {
                const show = passwordField.type === 'password';
                passwordField.type = show ? 'text' : 'password';
                passwordToggle.setAttribute('aria-label', show ? 'Hide default password' : 'Show default password');
                passwordToggle.innerHTML = show
                    ? '<i class="fas fa-eye-slash"></i>'
                    : '<i class="fas fa-eye"></i>';
            });
        }

        // Prevent form submission on Enter
        elements.form.addEventListener('submit', (e) => e.preventDefault());

        // File input button clicks. Only one listener per page instance is
        // attached, so a real click cannot trigger two file chooser calls.
        document.querySelectorAll('.file-input-btn').forEach(btn => {
            btn.addEventListener('click', function(event) {
                event.preventDefault();
                const wrapper = this.closest('.file-input-wrapper') || this.parentElement;
                const fileInput = wrapper ? wrapper.querySelector('input[type="file"]') : null;
                if (fileInput) fileInput.click();
            });
        });

        elements.form.dataset.institutionSettingsBound = '1';
    }

    /**
     * Switch to a tab
     */
    function switchTab(tabName) {
        const tabButton = document.querySelector(`[data-tab="${tabName}"]`);
        const tabContent = document.getElementById(`tab-${tabName}`);
        if (!tabButton || !tabContent) return;

        // Deactivate all tabs
        elements.tabButtons.forEach(btn => btn.classList.remove('active'));
        elements.tabContents.forEach(content => content.classList.remove('active'));

        // Activate selected tab
        tabButton.classList.add('active');
        tabContent.classList.add('active');
    }

    /**
     * Load settings from API
     */
    async function loadSettings() {
        try {
            state.isLoading = true;
            const response = await API.get(`${API_ENDPOINTS.INSTITUTIONS}/${state.institutionUUID}/settings`);
            
            if (!response.success) {
                throw new Error(response.message || 'Failed to load settings');
            }

            // Extract actual settings from nested response.data.data
            const settings = (response.data && response.data.data) ? response.data.data : response.data || {};
            const normalized = { ...settings };
            normalized.date_format = normalizeDateFormat(settings.date_format);
            normalized.time_format = normalizeTimeFormat(settings.time_format);
            state.initialSettings = JSON.parse(JSON.stringify(normalized));
            state.currentSettings = JSON.parse(JSON.stringify(normalized));
            state.dirtyFields.clear();

            // Populate form fields
            populateFormFields(normalized);
            
            // Clear any existing errors
            hideError();
            hideSuccess();
        } catch (error) {
            console.error('Error loading settings:', error);
            showError('Failed to load institution settings: ' + error.message);
        } finally {
            state.isLoading = false;
        }
    }

    function normalizeDateFormat(value) {
        const v = String(value || '').trim();
        const map = {
            'Y-m-d': 'YYYY-MM-DD',
            'd/m/Y': 'DD/MM/YYYY',
            'm/d/Y': 'MM/DD/YYYY',
            'd-m-Y': 'DD-MM-YYYY',
            'DD/MM/YYYY': 'DD/MM/YYYY',
            'MM/DD/YYYY': 'MM/DD/YYYY',
            'YYYY-MM-DD': 'YYYY-MM-DD',
            'DD-MM-YYYY': 'DD-MM-YYYY'
        };
        return map[v] || 'DD/MM/YYYY';
    }

    function normalizeTimeFormat(value) {
        const v = String(value || '').trim();
        if (v === '12' || v === '24') return v;
        // Legacy PHP-style defaults map to 24-hour.
        if (/H/.test(v)) return '24';
        if (/h|g/i.test(v)) return '12';
        return '24';
    }

    /**
     * Populate form fields with settings data
     */
    function populateFormFields(settings) {
        const normalized = { ...settings };
        if ('date_format' in normalized || normalized.date_format === undefined) {
            normalized.date_format = normalizeDateFormat(normalized.date_format);
        }
        if ('time_format' in normalized || normalized.time_format === undefined) {
            normalized.time_format = normalizeTimeFormat(normalized.time_format);
        }

        // Text and select fields
        Object.keys(normalized).forEach(key => {
            const field = elements.form.elements[key];
            if (field) {
                if (field.type === 'checkbox') {
                    field.checked = !!normalized[key];
                } else {
                    field.value = normalized[key] || '';
                }
            }
        });

        // Update file previews if URLs exist
        if (settings.logo_url) {
            showLogoPreview(settings.logo_url);
            document.getElementById('logoUrl').textContent = settings.logo_url;
        }
        if (settings.banner_url) {
            showBannerPreview(settings.banner_url);
            document.getElementById('bannerUrl').textContent = settings.banner_url;
        }
    }

    /**
     * Mark a field as dirty (modified)
     */
    function markFieldDirty(fieldName) {
        state.dirtyFields.add(fieldName);
        updateUnsavedIndicator();
        updateSaveButtonState();
    }

    /**
     * Update unsaved indicator visibility
     */
    function updateUnsavedIndicator() {
        if (state.dirtyFields.size > 0) {
            elements.unsavedIndicator.classList.add('show');
        } else {
            elements.unsavedIndicator.classList.remove('show');
        }
    }

    /**
     * Update save button state
     */
    function updateSaveButtonState() {
        const hasChanges = state.dirtyFields.size > 0;
        elements.saveBtn.disabled = !hasChanges || state.isSaving;
        elements.saveBtnFooter.disabled = !hasChanges || state.isSaving;
    }

    /**
     * Handle logo file upload
     */
    async function handleLogoUpload(e) {
        const file = e.target.files[0];
        if (!file) return;

        // Validate file
        const validation = validateFileUpload(file);
        if (!validation.valid) {
            showFieldError('logo_file', validation.error);
            return;
        }

        // Show local preview
        const reader = new FileReader();
        reader.onload = (e) => {
            document.getElementById('logoPreview').src = e.target.result;
            document.getElementById('logoPreview').classList.add('show');
        };
        reader.readAsDataURL(file);

        markFieldDirty('logo_file');
        
        // Upload file to server
        await uploadFile(file, 'logo_url');
    }

    /**
     * Handle banner file upload
     */
    async function handleBannerUpload(e) {
        const file = e.target.files[0];
        if (!file) return;

        // Validate file
        const validation = validateFileUpload(file);
        if (!validation.valid) {
            showFieldError('banner_file', validation.error);
            return;
        }

        // Show local preview
        const reader = new FileReader();
        reader.onload = (e) => {
            document.getElementById('bannerPreview').src = e.target.result;
            document.getElementById('bannerPreview').classList.add('show');
        };
        reader.readAsDataURL(file);

        markFieldDirty('banner_file');
        
        // Upload file to server
        await uploadFile(file, 'banner_url');
    }

    /**
     * Upload file to server
     */
    async function uploadFile(file, fieldName) {
        try {
            const formData = new FormData();
            formData.append('file', file);
            formData.append('category', 'institutions');

            // Use the API upload method
            const response = await API.upload(API_ENDPOINTS.FILE_UPLOAD, formData);

            if (!response.success || !response.data?.url) {
                throw new Error(response.message || 'Upload failed');
            }

            // Store the file URL in form (will be sent on save)
            const fileUrl = response.data.url;
            
            // Update the form field with the server URL (create hidden input if missing)
            let formField = elements.form.elements[fieldName];
            if (!formField) {
                formField = document.createElement('input');
                formField.type = 'hidden';
                formField.name = fieldName;
                elements.form.appendChild(formField);
                // refresh elements.form.elements reference is implicit
            }
            formField.value = fileUrl;

            // Show success and update preview
            if (fieldName === 'logo_url') {
                showLogoPreview(fileUrl);
                document.getElementById('logoUrl').textContent = fileUrl;
            } else if (fieldName === 'banner_url') {
                showBannerPreview(fileUrl);
                document.getElementById('bannerUrl').textContent = fileUrl;
            }

            markFieldDirty(fieldName);

        } catch (error) {
            console.error(`File upload error (${fieldName}):`, error);
            showFieldError(fieldName === 'logo_url' ? 'logo_file' : 'banner_file', 
                          error.message || 'File upload failed');
        }
    }

    /**
     * Resolve logo/banner preview URLs: static /assets/... come from the frontend
     * origin, uploaded /uploads/... from the API origin.
     */
    function resolvePreviewAssetUrl(url) {
        const raw = String(url || '').trim();
        if (!raw) return '';
        const origin = window.location.origin.replace(/\/$/, '');
        if (/^https?:\/\//i.test(raw)) {
            try {
                const u = new URL(raw);
                if (/^\/assets\//i.test(u.pathname) || /ghana-education-service\.png/i.test(u.pathname)) {
                    return `${origin}${u.pathname}${u.search}${u.hash}`;
                }
                return raw;
            } catch (_) { return raw; }
        }
        const clean = raw.replace(/^\/+/, '');
        if (/^assets\//i.test(clean) || /ghana-education-service\.png/i.test(clean)) {
            return `${origin}/${clean}`;
        }
        return `${API_BASE_URL}${raw.startsWith('/') ? raw : `/${raw}`}`;
    }

    /**
     * Show logo preview
     */
    function showLogoPreview(url) {
        const preview = document.getElementById('logoPreview');
        if (!preview) return;
        preview.src = resolvePreviewAssetUrl(url);
        preview.classList.add('show');
    }

    /**
     * Show banner preview
     */
    function showBannerPreview(url) {
        const preview = document.getElementById('bannerPreview');
        if (!preview) return;
        preview.src = resolvePreviewAssetUrl(url);
        preview.classList.add('show');
    }

    /**
     * Validate file upload
     */
    function validateFileUpload(file) {
        const maxSize = 5 * 1024 * 1024; // 5MB
        const allowedTypes = ['image/jpeg', 'image/png'];

        if (file.size > maxSize) {
            return { valid: false, error: 'File size exceeds 5MB limit' };
        }

        if (!allowedTypes.includes(file.type)) {
            return { valid: false, error: 'Only JPG and PNG files are allowed' };
        }

        return { valid: true };
    }

    /**
     * Validate form fields
     */
    function validateForm() {
        const errors = {};
        const form = elements.form;

        // School name is required
        if (!form.elements.school_name.value.trim()) {
            errors.school_name = 'School name is required';
        }

        // Academic year months validation
        if (!form.elements.academic_year_start_month.value) {
            errors.academic_year_start_month = 'Start month is required';
        }
        if (!form.elements.academic_year_end_month.value) {
            errors.academic_year_end_month = 'End month is required';
        }

        // A start month after the end month is valid: the academic year spans
        // the calendar year boundary (for example, September -> June).
        const startMonth = parseInt(form.elements.academic_year_start_month.value, 10);
        const endMonth = parseInt(form.elements.academic_year_end_month.value, 10);
        if (startMonth && endMonth && startMonth === endMonth) {
            errors.academic_year_start_month = 'Start and end month must be different';
        }

        // Color format validation (hex code)
        const primaryColor = form.elements.theme_primary_color.value;
        if (primaryColor && !isValidHexColor(primaryColor)) {
            errors.theme_primary_color = 'Invalid color format';
        }

        const secondaryColor = form.elements.theme_secondary_color.value;
        if (secondaryColor && !isValidHexColor(secondaryColor)) {
            errors.theme_secondary_color = 'Invalid color format';
        }

        // URL validation for social media
        const socialFields = ['social_facebook', 'social_twitter', 'social_instagram', 'social_linkedin'];
        socialFields.forEach(field => {
            const value = form.elements[field].value;
            if (value && !isValidURL(value)) {
                errors[field] = 'Invalid URL format';
            }
        });

        // fixerMarker: 2026-12-15 school-email-domain-default-password
        // School email domain is stored without the leading "@".
        const domainField = form.elements.school_email_domain;
        if (domainField) {
            const domain = String(domainField.value || '').trim().replace(/^@+/, '').toLowerCase();
            if (!domain) {
                errors.school_email_domain = 'School email domain is required';
            } else if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(domain)) {
                errors.school_email_domain = 'Enter a valid domain, for example gmail.com';
            }
        }

        const defaultPasswordField = form.elements.default_user_password;
        if (defaultPasswordField) {
            const value = String(defaultPasswordField.value || '');
            if (value.length < 8) {
                errors.default_user_password = 'Default password must be at least 8 characters';
            } else if (value.length > 255) {
                errors.default_user_password = 'Default password must not exceed 255 characters';
            }
        }

        state.errors = errors;
        displayFieldErrors(errors);
        return Object.keys(errors).length === 0;
    }

    /**
     * Check if string is valid hex color
     */
    function isValidHexColor(color) {
        return /^#([0-9A-Fa-f]{6}|[0-9A-Fa-f]{3})$/.test(color) || color.startsWith('#');
    }

    /**
     * Check if string is valid URL
     */
    function isValidURL(string) {
        try {
            new URL(string);
            return true;
        } catch (_) {
            return false;
        }
    }

    /**
     * Display field-level errors
     */
    function displayFieldErrors(errors) {
        // Clear all previous error states
        document.querySelectorAll('.form-group').forEach(group => {
            group.classList.remove('has-error');
            const errorMsg = group.querySelector('.error-message');
            if (errorMsg) errorMsg.textContent = '';
        });

        // Display new errors
        Object.keys(errors).forEach(fieldName => {
            const field = elements.form.elements[fieldName];
            if (field) {
                const formGroup = field.closest('.form-group');
                if (formGroup) {
                    formGroup.classList.add('has-error');
                    const errorMsg = formGroup.querySelector('.error-message');
                    if (errorMsg) {
                        errorMsg.textContent = errors[fieldName];
                    }
                }
            }
        });

        revealFirstFieldError(errors);
    }

    /**
     * Bring the first invalid field into view, including its tab.
     */
    function revealFirstFieldError(errors) {
        const firstFieldName = Object.keys(errors)[0];
        if (!firstFieldName) return;

        const field = elements.form.elements[firstFieldName];
        if (!field) return;

        const tabContent = field.closest('.tab-content');
        if (tabContent && tabContent.id && tabContent.id.startsWith('tab-')) {
            switchTab(tabContent.id.slice(4));
        }

        if (typeof field.focus === 'function') {
            field.focus({ preventScroll: true });
        }
        if (typeof field.scrollIntoView === 'function') {
            field.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    }

    /**
     * Show field error
     */
    function showFieldError(fieldName, message) {
        const field = elements.form.elements[fieldName];
        if (field) {
            const formGroup = field.closest('.form-group');
            if (formGroup) {
                formGroup.classList.add('has-error');
                const errorMsg = formGroup.querySelector('.error-message');
                if (errorMsg) {
                    errorMsg.textContent = message;
                }
            }
        }
    }

    /**
     * Collect form data
     */
    function collectFormData() {
        const formData = new FormData(elements.form);
        const data = {};

        // Convert FormData to object
        for (let [key, value] of formData.entries()) {
            if (key.endsWith('_file')) {
                // Skip file inputs - they're handled via upload
                continue;
            }

            if (value === 'on') {
                // Checkbox
                data[key] = true;
            } else if (value === 'off' || value === '') {
                // Empty or unchecked
                data[key] = key.includes('allow_') || key.includes('require_') ? 0 : value;
            } else {
                data[key] = value;
            }
        }

        // Ensure checkboxes are properly captured
        document.querySelectorAll('input[type="checkbox"]').forEach(checkbox => {
            data[checkbox.name] = checkbox.checked ? 1 : 0;
        });

        // Include file URLs if they were uploaded
        const logoUrlField = elements.form.elements['logo_url'];
        const bannerUrlField = elements.form.elements['banner_url'];
        if (logoUrlField?.value) data.logo_url = logoUrlField.value;
        if (bannerUrlField?.value) data.banner_url = bannerUrlField.value;

        // fixerMarker: 2026-12-15 school-email-domain-default-password
        // Normalize the domain the same way the API does. Never send an empty
        // password: it would clear the stored default.
        if (Object.prototype.hasOwnProperty.call(data, 'school_email_domain')) {
            const domain = String(data.school_email_domain || '').trim().replace(/^@+/, '').toLowerCase();
            data.school_email_domain = domain || 'gmail.com';
        }
        if (Object.prototype.hasOwnProperty.call(data, 'default_user_password')
            && String(data.default_user_password || '') === '') {
            delete data.default_user_password;
        }

        return data;
    }

    /**
     * Save settings
     */
    async function saveSettings() {
        // Validate form
        if (!validateForm()) {
            showError('Please fix the errors below and try again');
            return;
        }

        try {
            state.isSaving = true;
            elements.saveBtn.classList.add('loading');
            elements.saveBtnFooter.classList.add('loading');
            updateSaveButtonState();

            const data = collectFormData();

            // Send to API
            const response = await API.put(
                `${API_ENDPOINTS.INSTITUTIONS}/${state.institutionUUID}/settings`,
                data
            );

            if (!response.success) {
                throw new Error(response.message || 'Failed to save settings');
            }

            // Update initial settings (clear dirty state)
            state.initialSettings = JSON.parse(JSON.stringify(data));
            state.dirtyFields.clear();
            updateUnsavedIndicator();
            updateSaveButtonState();

            try {
                if (data.date_format) localStorage.setItem('lms_display_date_format', data.date_format);
                if (data.time_format) localStorage.setItem('lms_display_time_format', data.time_format);
            } catch (_) {}

            if (window.InstitutionBanner && typeof window.InstitutionBanner.getSettings === 'function') {
                if (typeof window.InstitutionBanner.updateThemeColors === 'function') {
                    window.InstitutionBanner.updateThemeColors(data);
                }
                // Refresh cached settings so other scripts on this page see the new formats.
                window.InstitutionBanner.getSettings(true);
            }

            // Show success message
            showSuccess('Institution settings saved successfully!');

        } catch (error) {
            console.error('Error saving settings:', error);
            
            // Check if it's a validation error from the backend. API errors
            // expose `status` and `body` (not `response.data`).
            const status = error.status ?? error.response?.status;
            const backendErrors = error.body?.errors || error.response?.data?.errors || {};

            if ((status === 400 || status === 422) && Object.keys(backendErrors).length > 0) {
                displayFieldErrors(backendErrors);
                showError('Please fix the validation errors and try again');
            } else {
                showError('Failed to save settings: ' + error.message);
            }
        } finally {
            state.isSaving = false;
            elements.saveBtn.classList.remove('loading');
            elements.saveBtnFooter.classList.remove('loading');
            updateSaveButtonState();
        }
    }


    /**
     * Show success alert
     */
    function showSuccess(message) {
        elements.successAlert.textContent = '✓ ' + message;
        elements.successAlert.style.display = 'block';
        hideError();

        // Auto-hide after 5 seconds
        setTimeout(() => {
            elements.successAlert.style.display = 'none';
        }, 5000);
    }

    /**
     * Show error alert
     */
    function showError(message) {
        elements.errorAlertMessage.textContent = message;
        elements.errorAlert.style.display = 'block';
        elements.successAlert.style.display = 'none';
    }

    /**
     * Hide error alert
     */
    function hideError() {
        elements.errorAlert.style.display = 'none';
    }

    /**
     * Hide success alert
     */
    function hideSuccess() {
        elements.successAlert.style.display = 'none';
    }

    /**
     * Public API
     */
    return {
        init: init
    };
})();

/**
 * Page initialization
 */
document.addEventListener('page:loaded', (e) => {
    if (e.detail && e.detail.page === 'institution-settings') {
        InstitutionSettings.init();
    }
});
