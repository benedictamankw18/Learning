/**
 * System Settings Page Script
 * Handles system-wide configuration management including:
 * - Site settings (name, URL, timezone)
 * - Email configuration (SMTP settings)
 * - Authentication settings (registration, verification)
 * - Third-party integrations (Google Analytics, etc.)
 * 
 * Requires: SystemAPI (from api.js)
 */
(function() {
    'use strict';
    
    console.log('System settings script loaded');
    
    // Ensure SystemAPI is available
    if (typeof SystemAPI === 'undefined') {
        console.error('SystemAPI not found! Make sure api.js is loaded before system.js');
        return;
    }
    
    // The settings form is injected by the hash router, so initialize after that page loads.
    document.addEventListener('page:loaded', function(e) {
        if (e.detail && e.detail.page === 'system') {
            requestAnimationFrame(() => {
                initializeSystemSettings();
            });
        }
    });

    function initializeSystemSettings() {
        const root = document.querySelector('.system-settings-page');
        if (!root) return;
        
        // Tab switching
        const tabs = root.querySelectorAll('.settings-tab');
        const panels = root.querySelectorAll('.settings-panel');
        
        if (tabs.length === 0 || panels.length === 0) {
            console.error('System settings tabs or panels were not found.');
            return;
        }

        // Remove any existing event listeners by cloning and replacing (prevents duplicate listeners)
        tabs.forEach(tab => {
            const newTab = tab.cloneNode(true);
            tab.parentNode.replaceChild(newTab, tab);
        });
        
        // Reselect tabs after cloning
        const freshTabs = document.querySelectorAll('.settings-tab');
        
        freshTabs.forEach(tab => {
            tab.addEventListener('click', () => {
                const targetTab = tab.dataset.tab;
                
                // Update tabs
                freshTabs.forEach(t => t.classList.remove('active-tab'));
                tab.classList.add('active-tab');
                
                // Update panels
                panels.forEach(p => p.classList.remove('active-panel'));
                const targetPanel = document.getElementById(`tab-${targetTab}`);
                if (targetPanel) targetPanel.classList.add('active-panel');

                if (targetTab === 'sms') {
                    loadSmsBalance();
                }
            });
        });
        
        // Load settings
        async function loadSmsBalance() {
            const valueEl = document.getElementById('smsBalanceValue');
            if (!valueEl) return;
            valueEl.textContent = 'Loading...';
            try {
                const response = await SystemAPI.getSmsBalance();
                const data = response?.data || {};
                if (!data.configured) {
                    valueEl.textContent = 'Not configured';
                    return;
                }
                if (!data.available || data.balance === null || data.balance === undefined || data.balance === '') {
                    valueEl.textContent = 'Unavailable';
                    return;
                }
                const currency = data.currency ? ` ${data.currency}` : '';
                valueEl.textContent = `${data.balance}${currency}`;
            } catch (error) {
                console.error('Failed to load SMS balance:', error);
                valueEl.textContent = 'Unavailable';
            }
        }

        function openTestSmsModal() {
            const formHtml = `
                <div id="testSmsForm" style="display:flex;flex-direction:column;gap:12px;">
                    <div style="display:flex;flex-direction:column;gap:6px;">
                        <label for="testSmsPhone" style="font-weight:600;">Phone Number</label>
                        <input type="tel" id="testSmsPhone" placeholder="e.g. 024XXXXXXX or +233..." style="width:100%;padding:10px 12px;border:1px solid #d1d5db;border-radius:8px;">
                        <small style="color:#6b7280;">Enter the recipient phone number.</small>
                    </div>
                    <div style="display:flex;flex-direction:column;gap:6px;">
                        <label for="testSmsMessage" style="font-weight:600;">Message</label>
                        <textarea id="testSmsMessage" rows="4" maxlength="480" placeholder="Type your test message..." style="width:100%;padding:10px 12px;border:1px solid #d1d5db;border-radius:8px;resize:vertical;"></textarea>
                        <small style="color:#6b7280;">Max 480 characters.</small>
                    </div>
                    <div id="testSmsError" style="display:none;color:#b91c1c;background:#fef2f2;border:1px solid #fecaca;padding:8px 10px;border-radius:8px;font-size:13px;"></div>
                </div>
            `;

            showModal('Send Test SMS', formHtml, null, {
                mode: 'confirm',
                confirmText: 'Send SMS',
                cancelText: 'Cancel'
            });

            // Override default confirm behavior so we can validate/send without closing on error.
            setTimeout(() => {
                const overlay = document.getElementById('modalOverlay');
                if (!overlay) return;
                const confirmBtn = overlay.querySelector('#modalConfirmBtn');
                if (!confirmBtn) return;
                const newConfirmBtn = confirmBtn.cloneNode(true);
                confirmBtn.parentNode.replaceChild(newConfirmBtn, confirmBtn);
                newConfirmBtn.textContent = 'Send SMS';

                newConfirmBtn.addEventListener('click', async () => {
                    const phoneInput = overlay.querySelector('#testSmsPhone');
                    const messageInput = overlay.querySelector('#testSmsMessage');
                    const errorBox = overlay.querySelector('#testSmsError');
                    const phone = (phoneInput?.value || '').trim();
                    const message = (messageInput?.value || '').trim();

                    const showError = (msg) => {
                        if (!errorBox) return;
                        errorBox.textContent = msg;
                        errorBox.style.display = 'block';
                    };
                    if (errorBox) { errorBox.style.display = 'none'; errorBox.textContent = ''; }

                    if (!phone) { showError('Phone number is required.'); return; }
                    if (!message) { showError('Message is required.'); return; }

                    const originalText = newConfirmBtn.textContent;
                    newConfirmBtn.disabled = true;
                    newConfirmBtn.textContent = 'Sending...';
                    try {
                        const res = await SystemAPI.sendTestSms({ phone_number: phone, message });
                        if (typeof showToast === 'function') {
                            showToast(res?.message || 'Test SMS sent', 'success');
                        } else if (window.showAlertModal) {
                            window.showAlertModal(res?.message || 'Test SMS sent', 'Success');
                        }
                        closeModal(true);
                        loadSmsBalance();
                    } catch (error) {
                        console.error('Test SMS failed:', error);
                        showError(error?.message || 'Failed to send test SMS.');
                    } finally {
                        newConfirmBtn.disabled = false;
                        newConfirmBtn.textContent = originalText;
                    }
                });
            }, 0);
        }

        function defaultTeamMembers() {
            return [
                { name: 'Sarah Johnson', role: 'CEO & Founder', image_url: 'assets/img/OIP.png', linkedin_url: '#', twitter_url: '#', github_url: '', dribbble_url: '', email: '', is_visible: true },
                { name: 'Michael Chen', role: 'Lead Developer', image_url: 'assets/img/OIP.png', linkedin_url: '#', twitter_url: '', github_url: '#', dribbble_url: '', email: '', is_visible: true },
                { name: 'Emily Rodriguez', role: 'Education Specialist', image_url: 'assets/img/OIP.png', linkedin_url: '#', twitter_url: '#', github_url: '', dribbble_url: '', email: '', is_visible: true },
                { name: 'David Kim', role: 'UX Designer', image_url: 'assets/img/OIP.png', linkedin_url: '#', twitter_url: '', github_url: '', dribbble_url: '#', email: '', is_visible: true }
            ];
        }

        function escapeHtml(value) {
            return String(value ?? '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        }

        function renderTeamMembersEditor(members) {
            const container = document.getElementById('teamMembersEditor');
            if (!container) return;
            const list = Array.isArray(members) && members.length ? members : [];
            if (!list.length) {
                container.innerHTML = '<div class="muted" style="padding:10px 0;color:#6b7280;">No team members yet. Click "Add Team Member".</div>';
                return;
            }

            container.innerHTML = list.map((m, idx) => {
                const member = m && typeof m === 'object' ? m : {};
                const checked = member.is_visible === false ? '' : 'checked';
                return `
                    <div class="team-member-row" data-index="${idx}" style="border:1px solid #e5e7eb;border-radius:10px;padding:14px;background:#fafafa;">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px;">
                            <strong style="font-size:14px;">Team Member ${idx + 1}</strong>
                            <button type="button" class="btn btn-secondary remove-team-member-btn" data-index="${idx}" style="padding:6px 10px;">Remove</button>
                        </div>
                        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;">
                            <div class="form-group" style="margin:0;">
                                <label>Name *</label>
                                <input type="text" class="team-name" value="${escapeHtml(member.name || '')}" maxlength="80" placeholder="Full name">
                            </div>
                            <div class="form-group" style="margin:0;">
                                <label>Role *</label>
                                <input type="text" class="team-role" value="${escapeHtml(member.role || '')}" maxlength="80" placeholder="Role / title">
                            </div>
                            <div class="form-group" style="margin:0;">
                                <label>Image URL / Path</label>
                                <input type="text" class="team-image-url" value="${escapeHtml(member.image_url || '')}" maxlength="500" placeholder="assets/img/OIP.png or https://...">
                                <div style="display:flex;gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap;">
                                    <input type="file" class="team-image-file" accept="image/*" style="max-width:220px;">
                                    <button type="button" class="btn btn-secondary upload-team-image-btn" data-index="${idx}" style="padding:6px 10px;">Upload Image</button>
                                    <small class="team-image-upload-status" style="color:#6b7280;"></small>
                                </div>
                            </div>
                            <div class="form-group" style="margin:0;">
                                <label>Email (optional)</label>
                                <input type="email" class="team-email" value="${escapeHtml(member.email || '')}" maxlength="150" placeholder="name@example.com">
                            </div>
                            <div class="form-group" style="margin:0;">
                                <label>LinkedIn URL</label>
                                <input type="text" class="team-linkedin" value="${escapeHtml(member.linkedin_url || '')}" maxlength="500" placeholder="https://...">
                            </div>
                            <div class="form-group" style="margin:0;">
                                <label>Twitter/X URL</label>
                                <input type="text" class="team-twitter" value="${escapeHtml(member.twitter_url || '')}" maxlength="500" placeholder="https://...">
                            </div>
                            <div class="form-group" style="margin:0;">
                                <label>GitHub URL</label>
                                <input type="text" class="team-github" value="${escapeHtml(member.github_url || '')}" maxlength="500" placeholder="https://...">
                            </div>
                            <div class="form-group" style="margin:0;">
                                <label>Dribbble URL</label>
                                <input type="text" class="team-dribbble" value="${escapeHtml(member.dribbble_url || '')}" maxlength="500" placeholder="https://...">
                            </div>
                        </div>
                        <label style="display:inline-flex;align-items:center;gap:8px;margin-top:10px;font-size:13px;">
                            <input type="checkbox" class="team-visible" ${checked}> Visible on landing page
                        </label>
                    </div>
                `;
            }).join('');

            container.querySelectorAll('.remove-team-member-btn').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const index = Number(btn.getAttribute('data-index'));
                    const current = collectTeamMembers();
                    current.splice(index, 1);
                    renderTeamMembersEditor(current);
                });
            });

            container.querySelectorAll('.upload-team-image-btn').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    const row = btn.closest('.team-member-row');
                    if (!row) return;
                    const fileInput = row.querySelector('.team-image-file');
                    const urlInput = row.querySelector('.team-image-url');
                    const status = row.querySelector('.team-image-upload-status');
                    const file = fileInput?.files?.[0];
                    if (!file) {
                        if (status) { status.textContent = 'Choose an image first.'; status.style.color = '#b91c1c'; }
                        return;
                    }
                    const formData = new FormData();
                    formData.append('file', file);
                    formData.append('category', 'team');
                    const original = btn.textContent;
                    btn.disabled = true;
                    btn.textContent = 'Uploading...';
                    if (status) { status.textContent = ''; status.style.color = '#6b7280'; }
                    try {
                        const res = await FileAPI.upload(formData);
                        const payload = res?.data || res || {};
                        const uploadedUrl = payload.url || payload.api_url || payload.path || '';
                        if (!uploadedUrl) throw new Error('Upload succeeded but no file URL was returned.');
                        if (urlInput) urlInput.value = uploadedUrl;
                        if (status) { status.textContent = 'Image uploaded.'; status.style.color = '#166534'; }
                        if (fileInput) fileInput.value = '';
                    } catch (error) {
                        console.error('Team image upload failed:', error);
                        if (status) { status.textContent = error?.message || 'Upload failed.'; status.style.color = '#b91c1c'; }
                    } finally {
                        btn.disabled = false;
                        btn.textContent = original;
                    }
                });
            });
        }

        function collectTeamMembers() {
            const container = document.getElementById('teamMembersEditor');
            if (!container) return [];
            const rows = Array.from(container.querySelectorAll('.team-member-row'));
            return rows.map((row, index) => ({
                name: row.querySelector('.team-name')?.value.trim() || '',
                role: row.querySelector('.team-role')?.value.trim() || '',
                image_url: row.querySelector('.team-image-url')?.value.trim() || '',
                email: row.querySelector('.team-email')?.value.trim() || '',
                linkedin_url: row.querySelector('.team-linkedin')?.value.trim() || '',
                twitter_url: row.querySelector('.team-twitter')?.value.trim() || '',
                github_url: row.querySelector('.team-github')?.value.trim() || '',
                dribbble_url: row.querySelector('.team-dribbble')?.value.trim() || '',
                is_visible: !!row.querySelector('.team-visible')?.checked,
                sort_order: index
            }));
        }

        async function loadSettings() {
        try {
            const response = await SystemAPI.getSettings();
            const settings = response.data || {};
            
            console.log('Settings loaded:', settings);
            
            // Populate forms
            if (settings.site_name) document.getElementById('site_name').value = settings.site_name;
            if (settings.site_url) document.getElementById('site_url').value = settings.site_url;
            if (settings.timezone) document.getElementById('timezone').value = settings.timezone;

            const contactOffice = document.getElementById('contact_office_location');
            if (contactOffice) contactOffice.value = settings.contact_office_location || '';
            const contactPhone = document.getElementById('contact_phone');
            if (contactPhone) contactPhone.value = settings.contact_phone || '';
            const contactHours = document.getElementById('contact_hours');
            if (contactHours) contactHours.value = settings.contact_hours || '';
            const supportEmail = document.getElementById('contact_support_email');
            if (supportEmail) supportEmail.value = settings.contact_support_email || '';
            const complaintsEmail = document.getElementById('contact_complaints_email');
            if (complaintsEmail) complaintsEmail.value = settings.contact_complaints_email || '';

            const smsSenderId = document.getElementById('agoosms_sender_id');
            if (smsSenderId) smsSenderId.value = settings.agoosms_sender_id || '';
            const smsApiKey = document.getElementById('agoosms_api_key');
            if (smsApiKey) smsApiKey.value = '';
            const smsApiKeyHint = document.getElementById('agoosms_api_key_hint');
            if (smsApiKeyHint) {
                smsApiKeyHint.textContent = settings.agoosms_api_key_configured
                    ? 'An API key is currently configured. Leave blank to keep it, or enter a new key to replace it.'
                    : 'No API key saved. Enter an AgooSMS API key, or leave blank to use the API environment variable if configured.';
            }
            
            if (settings.smtp_host) document.getElementById('smtp_host').value = settings.smtp_host;
            if (settings.smtp_port) document.getElementById('smtp_port').value = settings.smtp_port;
            if (settings.from_address) document.getElementById('from_address').value = settings.from_address;
            if (settings.enable_email_notifications !== undefined) {
                document.getElementById('enable_email_notifications').value = Number(settings.enable_email_notifications) === 1 ? '1' : '0';
            }
            if (settings.enable_sms_notifications !== undefined) {
                const smsToggle = document.getElementById('enable_sms_notifications');
                if (smsToggle) smsToggle.value = Number(settings.enable_sms_notifications) === 1 ? '1' : '0';
            }
            
            if (settings.allow_registration !== undefined) {
                document.getElementById('allow_registration').value = settings.allow_registration ? '1' : '0';
            }
            if (settings.require_verification !== undefined) {
                document.getElementById('require_verification').value = settings.require_verification ? '1' : '0';
            }
            
            if (settings.ga_id) document.getElementById('ga_id').value = settings.ga_id;
            if (settings.integrations_note) document.getElementById('integrations_note').value = settings.integrations_note;

            const teamMembers = Array.isArray(settings.team_members) ? settings.team_members : defaultTeamMembers();
            renderTeamMembersEditor(teamMembers);
            
            // Update last saved time
            if (settings.updated_at) {
                document.getElementById('lastSavedTime').textContent = settings.updated_at;
            }

            loadSmsBalance();
        } catch (error) {
            console.error('Failed to load settings:', error);
        }
        }
        
        // Save settings
        async function saveSettings(data, formButton) {
        const buttonMarkup = formButton.innerHTML;
        try {
            formButton.disabled = true;
            formButton.innerHTML = '<span>Saving...</span>';
            
            console.log('Saving settings:', data);
            const response = await SystemAPI.saveSettings(data);
            console.log('Settings saved successfully:', response);
            
            if (typeof showToast === 'function') {
                showToast('Settings saved successfully', 'success');
            } else {
                if (window.showAlertModal) { window.showAlertModal('Settings saved successfully!', 'Success'); }
            }
            
            await loadSettings();
        } catch (error) {
            console.error('Save failed:', error);
            const message = error.message || 'Failed to save settings';
            if (typeof showToast === 'function') {
                showToast(message, 'error');
            } else {
                if (window.showAlertModal) { window.showAlertModal('Error: ' + message, 'Error'); }
            }
        } finally {
            formButton.disabled = false;
            formButton.innerHTML = buttonMarkup;
        }
        }
        
        // Form handlers - attach only if elements exist
        // Clone forms to remove any existing event listeners
        const siteForm = document.getElementById('siteForm');
        if (siteForm) {
            const newSiteForm = siteForm.cloneNode(true);
            siteForm.parentNode.replaceChild(newSiteForm, siteForm);
            
            newSiteForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const data = {
                    site_name: document.getElementById('site_name').value.trim(),
                    site_url: document.getElementById('site_url').value.trim(),
                    timezone: document.getElementById('timezone').value.trim() || 'UTC'
                };
                await saveSettings(data, e.submitter || newSiteForm.querySelector('button[type="submit"]'));
            });
        }
        
        const emailForm = document.getElementById('emailForm');
        if (emailForm) {
            const newEmailForm = emailForm.cloneNode(true);
            emailForm.parentNode.replaceChild(newEmailForm, emailForm);
            
            newEmailForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const data = {
                    smtp_host: document.getElementById('smtp_host').value.trim(),
                    smtp_port: parseInt(document.getElementById('smtp_port').value),
                    from_address: document.getElementById('from_address').value.trim(),
                    enable_email_notifications: document.getElementById('enable_email_notifications').value === '1' ? 1 : 0
                };
                await saveSettings(data, e.submitter || newEmailForm.querySelector('button[type="submit"]'));
            });
        }
        
        const authForm = document.getElementById('authForm');
        if (authForm) {
            const newAuthForm = authForm.cloneNode(true);
            authForm.parentNode.replaceChild(newAuthForm, authForm);
            
            newAuthForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const data = {
                    allow_registration: document.getElementById('allow_registration').value === '1' ? 1 : 0,
                    require_verification: document.getElementById('require_verification').value === '1' ? 1 : 0
                };
                await saveSettings(data, e.submitter || newAuthForm.querySelector('button[type="submit"]'));
            });
        }
        
        const integrationsForm = document.getElementById('integrationsForm');
        if (integrationsForm) {
            const newIntegrationsForm = integrationsForm.cloneNode(true);
            integrationsForm.parentNode.replaceChild(newIntegrationsForm, integrationsForm);
            
            newIntegrationsForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const data = {
                    ga_id: document.getElementById('ga_id').value.trim(),
                    integrations_note: document.getElementById('integrations_note').value.trim()
                };
                await saveSettings(data, e.submitter || newIntegrationsForm.querySelector('button[type="submit"]'));
            });
        }

        const teamForm = document.getElementById('teamForm');
        if (teamForm) {
            const newTeamForm = teamForm.cloneNode(true);
            teamForm.parentNode.replaceChild(newTeamForm, teamForm);

            newTeamForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const teamMembers = collectTeamMembers()
                    .filter(m => m.name || m.role || m.image_url || m.email || m.linkedin_url || m.twitter_url || m.github_url || m.dribbble_url)
                    .map((m, index) => ({ ...m, sort_order: index }));

                const invalid = teamMembers.find(m => !m.name || !m.role);
                if (invalid) {
                    showError('Each team member needs a name and role.');
                    return;
                }
                await saveSettings({ team_members: teamMembers }, e.submitter || newTeamForm.querySelector('button[type="submit"]'));
            });
        }

        const addTeamMemberBtn = document.getElementById('addTeamMemberBtn');
        if (addTeamMemberBtn) {
            const freshAddBtn = addTeamMemberBtn.cloneNode(true);
            addTeamMemberBtn.parentNode.replaceChild(freshAddBtn, addTeamMemberBtn);
            freshAddBtn.addEventListener('click', () => {
                const current = collectTeamMembers();
                current.push({ name: '', role: '', image_url: 'assets/img/OIP.png', linkedin_url: '', twitter_url: '', github_url: '', dribbble_url: '', email: '', is_visible: true, sort_order: current.length });
                renderTeamMembersEditor(current);
            });
        }

        const contactForm = document.getElementById('contactForm');
        if (contactForm) {
            const newContactForm = contactForm.cloneNode(true);
            contactForm.parentNode.replaceChild(newContactForm, contactForm);

            newContactForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const data = {
                    contact_office_location: document.getElementById('contact_office_location').value.trim(),
                    contact_phone: document.getElementById('contact_phone').value.trim(),
                    contact_hours: document.getElementById('contact_hours').value.trim(),
                    contact_support_email: document.getElementById('contact_support_email').value.trim(),
                    contact_complaints_email: document.getElementById('contact_complaints_email').value.trim()
                };
                await saveSettings(data, e.submitter || newContactForm.querySelector('button[type="submit"]'));
            });
        }

        const smsForm = document.getElementById('smsForm');
        if (smsForm) {
            const newSmsForm = smsForm.cloneNode(true);
            smsForm.parentNode.replaceChild(newSmsForm, smsForm);

            newSmsForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const data = {
                    agoosms_sender_id: document.getElementById('agoosms_sender_id').value.trim(),
                    enable_sms_notifications: document.getElementById('enable_sms_notifications').value === '1' ? 1 : 0
                };
                const apiKey = document.getElementById('agoosms_api_key').value.trim();
                if (apiKey !== '') {
                    data.agoosms_api_key = apiKey;
                }
                await saveSettings(data, e.submitter || newSmsForm.querySelector('button[type="submit"]'));
                loadSmsBalance();
            });
        }

        const refreshSmsBalanceBtn = document.getElementById('refreshSmsBalanceBtn');
        if (refreshSmsBalanceBtn) {
            refreshSmsBalanceBtn.addEventListener('click', () => {
                loadSmsBalance();
            });
        }

        const openSmsTestBtn = document.getElementById('openSmsTestBtn');
        if (openSmsTestBtn) {
            openSmsTestBtn.addEventListener('click', () => {
                openTestSmsModal();
            });
        }
    
        // Load settings
        if (siteForm || emailForm || authForm || integrationsForm || contactForm || smsForm || teamForm) {
            console.log('Loading settings from database...');
            loadSettings();
        } else {
            console.warn('No forms found to populate with settings');
        }
        
        console.log('System settings page ready');
    } // end initializeSystemSettings
})();