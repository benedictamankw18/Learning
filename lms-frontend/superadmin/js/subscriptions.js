(function () {
    const state = {
        page: 1,
        limit: 25,
        search: '',
        status: '',
        total: 0,
        pages: 1,
        plans: [],
        institutionId: '',
        busy: false,
        verifiedInstitutionCode: '',
    };

    document.addEventListener('page:loaded', function (event) {
        if (event.detail && event.detail.page === 'subscriptions') init();
    });

    function init() {
        const root = document.getElementById('subscriptionsPage');
        if (!root || root.dataset.initialized === '1') return;
        root.dataset.initialized = '1';
        state.page = 1;
        state.search = '';
        state.status = '';

        const params = new URLSearchParams(String(window.location.hash || '').split('?')[1] || '');
        state.institutionId = params.get('institution_id') || '';
        try {
            state.institutionId = state.institutionId || localStorage.getItem('superadmin.subscriptions.institutionId') || '';
            localStorage.removeItem('superadmin.subscriptions.institutionId');
        } catch (_) {}

        const clearInstitution = root.querySelector('#subsClearInstitution');
        clearInstitution.hidden = !state.institutionId;
        clearInstitution.addEventListener('click', function () {
            state.institutionId = '';
            clearInstitution.hidden = true;
            loadSubscriptions();
        });
        root.querySelector('#subsSearch').addEventListener('input', debounce(function (event) {
            state.search = event.target.value.trim();
            state.page = 1;
            loadSubscriptions();
        }, 250));
        root.querySelector('#subsStatus').addEventListener('change', function (event) {
            state.status = event.target.value;
            state.page = 1;
            loadSubscriptions();
        });
        root.querySelector('#subsRefreshBtn').addEventListener('click', refresh);
        root.querySelector('#subsPrev').addEventListener('click', function () {
            if (state.page > 1) { state.page--; loadSubscriptions(); }
        });
        root.querySelector('#subsNext').addEventListener('click', function () {
            if (state.page < state.pages) { state.page++; loadSubscriptions(); }
        });
        root.querySelector('#subsCreateBtn').addEventListener('click', function () { openForm('create'); });
        root.querySelector('#subsDialogCancel').addEventListener('click', closeForm);
        root.querySelector('#subsDialog').addEventListener('click', function (event) {
            if (event.target === this) closeForm();
        });
        root.querySelector('#subsForm').addEventListener('submit', submitForm);
        root.querySelector('#subsForm [name="subscription_plan"]').addEventListener('change', applySelectedPlan);
        root.querySelector('#subsVerifyCodeBtn').addEventListener('click', verifyInstitutionCode);
        root.querySelector('#subsForm [name="institution_code"]').addEventListener('input', function () {
            state.verifiedInstitutionCode = '';
            setCodeStatus('', '');
        });
        root.querySelector('#subsRows').addEventListener('click', handleRowAction);

        loadPlans();
        refresh();
    }

    async function refresh() {
        await Promise.all([loadStatistics(), loadSubscriptions()]);
    }

    async function loadStatistics() {
        const target = document.getElementById('subsStats');
        if (!target) return;
        target.innerHTML = '<div class="subs-card"><div class="subs-card-label">Loading subscription statistics…</div></div>';
        try {
            const response = await SubscriptionAPI.getStatistics();
            const stats = response.data || {};
            const items = [
                ['Total subscriptions', stats.total_subscriptions],
                ['Active', stats.active_subscriptions],
                ['Expiring soon', stats.expiring_soon],
                ['Expired', stats.expired_subscriptions],
                ['Inactive / suspended', stats.inactive_subscriptions],
            ];
            target.innerHTML = items.map(function (item) {
                return '<div class="subs-card"><div class="subs-card-label">' + escapeHtml(item[0]) +
                    '</div><div class="subs-card-value">' + escapeHtml(String(Number(item[1]) || 0)) + '</div></div>';
            }).join('');
        } catch (error) {
            target.innerHTML = '<div class="subs-panel subs-message error" style="grid-column:1/-1;">Could not load subscription statistics. ' +
                escapeHtml(error.message) + '</div>';
        }
    }

    async function loadSubscriptions() {
        const rows = document.getElementById('subsRows');
        if (!rows) return;
        rows.innerHTML = '<tr><td colspan="6" class="subs-message">Loading subscriptions…</td></tr>';
        const params = { page: state.page, limit: state.limit };
        if (state.search) params.search = state.search;
        if (state.status) params.status = state.status;
        if (state.institutionId) params.institution_id = state.institutionId;

        try {
            const response = await SubscriptionAPI.getAll(params);
            const data = response.data || {};
            const subscriptions = Array.isArray(data.subscriptions) ? data.subscriptions : [];
            const pagination = data.pagination || {};
            state.total = Number(pagination.total) || 0;
            state.page = Number(pagination.page) || 1;
            state.limit = Number(pagination.limit) || state.limit;
            state.pages = Math.max(1, Number(pagination.pages) || 1);
            renderRows(subscriptions);
            renderPagination();
        } catch (error) {
            rows.innerHTML = '<tr><td colspan="6" class="subs-message error">Could not load subscriptions. ' +
                escapeHtml(error.message) + ' <button class="btn btn-outline btn-sm" data-subs-retry>Retry</button></td></tr>';
            const retry = rows.querySelector('[data-subs-retry]');
            if (retry) retry.addEventListener('click', loadSubscriptions);
            document.getElementById('subsPageSummary').textContent = 'Subscriptions unavailable';
        }
    }

    function renderRows(subscriptions) {
        const rows = document.getElementById('subsRows');
        if (!subscriptions.length) {
            rows.innerHTML = '<tr><td colspan="6" class="subs-message">No subscriptions match the current filters.</td></tr>';
            return;
        }
        rows.innerHTML = subscriptions.map(function (item) {
            const institution = '<strong>' + escapeHtml(item.institution_name || 'Unnamed institution') + '</strong><br><span style="color:#64748b;">' +
                escapeHtml(item.institution_code || '') + '</span>';
            const status = String(item.subscription_status || item.status || 'inactive').toLowerCase();
            const isInactive = item.status !== 'active';
            const actions = '<div class="subs-actions">' +
                '<button type="button" class="btn btn-outline btn-sm" data-action="edit" data-id="' + Number(item.institution_id) + '">Edit</button>' +
                '<button type="button" class="btn btn-outline btn-sm" data-action="renew" data-id="' + Number(item.institution_id) + '">Renew</button>' +
                (isInactive ? '' : '<button type="button" class="btn btn-outline btn-sm" data-action="cancel" data-id="' + Number(item.institution_id) + '">Cancel</button>') +
                '</div>';
            return '<tr data-subscription="' + Number(item.institution_id) + '">' +
                '<td>' + institution + '</td>' +
                '<td>' + escapeHtml(item.subscription_plan || '—') + '</td>' +
                '<td><span class="subs-badge ' + escapeHtml(status) + '">' + escapeHtml(status.replace(/_/g, ' ')) + '</span></td>' +
                '<td>' + escapeHtml(formatDate(item.subscription_expires_at)) + '</td>' +
                '<td>' + escapeHtml(String(item.max_students || 0)) + ' students / ' + escapeHtml(String(item.max_teachers || 0)) + ' teachers</td>' +
                '<td>' + actions + '</td></tr>';
        }).join('');
    }

    function renderPagination() {
        const first = state.total === 0 ? 0 : (state.page - 1) * state.limit + 1;
        const last = Math.min(state.page * state.limit, state.total);
        document.getElementById('subsPageSummary').textContent =
            'Showing ' + first + '–' + last + ' of ' + state.total + ' subscriptions';
        document.getElementById('subsPrev').disabled = state.page <= 1;
        document.getElementById('subsNext').disabled = state.page >= state.pages;
    }

    async function loadPlans() {
        const target = document.getElementById('subsPlans');
        try {
            const response = await SubscriptionAPI.getPlans();
            state.plans = Array.isArray(response.data) ? response.data : [];
            if (!state.plans.length) throw new Error('No active plans are configured.');
            const planSelect = document.querySelector('#subsForm [name="subscription_plan"]');
            planSelect.innerHTML = state.plans.map(function (plan) {
                return '<option value="' + escapeHtml(plan.name) + '">' + escapeHtml(plan.name) + '</option>';
            }).join('');
            target.innerHTML = state.plans.map(function (plan) {
                const features = Array.isArray(plan.features) && plan.features.length
                    ? '<p>' + escapeHtml(plan.features.join(' · ')) + '</p>'
                    : '';
                return '<article class="subs-panel subs-plan"><h3>' + escapeHtml(plan.name) + '</h3>' +
                    '<p>' + escapeHtml(plan.duration || 'Manual term') + ' · ' + escapeHtml(plan.currency || 'GHS') + ' ' +
                    escapeHtml(formatAmount(plan.amount)) + '</p><p>Up to ' + escapeHtml(String(plan.max_students || 0)) +
                    ' students and ' + escapeHtml(String(plan.max_teachers || 0)) + ' teachers</p>' + features + '</article>';
            }).join('');
        } catch (error) {
            target.innerHTML = '<div class="subs-panel subs-message error" style="grid-column:1/-1;">Could not load available plans. ' +
                escapeHtml(error.message) + '</div>';
        }
    }

    function handleRowAction(event) {
        const button = event.target.closest('button[data-action]');
        if (!button || state.busy) return;
        const id = Number(button.dataset.id);
        const row = button.closest('tr');
        if (!id || !row) return;
        const subscription = {
            institution_id: id,
            institution_name: row.cells[0].querySelector('strong').textContent,
            subscription_plan: row.cells[1].textContent,
            subscription_status: row.cells[2].textContent.trim().replace(/ /g, '_').toLowerCase(),
            subscription_expires_at: row.cells[3].textContent,
        };
        const action = button.dataset.action;
        if (action === 'edit' || action === 'renew') {
            SubscriptionAPI.getById(id).then(function (response) {
                openForm(action, response.data || subscription);
            }).catch(function (error) {
                notify('Could not load subscription: ' + error.message, 'error');
            });
        } else if (action === 'cancel') {
            if (!window.confirm('Cancel this subscription? The institution will be set inactive and cannot sign in.')) return;
            setBusy(true);
            SubscriptionAPI.cancel(id).then(function () {
                logInstitutionActivity(
                    'subscription_cancelled',
                    'Cancelled subscription for ' + subscription.institution_name,
                    id
                );
                notify('Subscription cancelled; institution is inactive.', 'success');
                return refresh();
            }).catch(function (error) {
                notify('Could not cancel subscription: ' + error.message, 'error');
            }).finally(function () { setBusy(false); });
        }
    }

    function openForm(mode, item) {
        if (!state.plans.length) {
            notify('Available plans could not be loaded. Please retry.', 'error');
            return;
        }
        const dialog = document.getElementById('subsDialog');
        const form = document.getElementById('subsForm');
        const oldTypeOption = form.elements.institution_type.querySelector('[data-current-type]');
        if (oldTypeOption) oldTypeOption.remove();
        form.reset();
        const planSelect = form.elements.subscription_plan;
        const previousPlanOption = planSelect.querySelector('[data-current-plan]');
        if (previousPlanOption) previousPlanOption.remove();
        state.verifiedInstitutionCode = '';
        form.elements.institution_id.value = item ? item.institution_id : '';
        const isCreate = mode === 'create';
        const isRenew = mode === 'renew';
        document.getElementById('subsDialogTitle').textContent =
            isCreate ? 'Create institution subscription' : (isRenew ? 'Renew subscription' : 'Update subscription');
        form.elements.institution_code.value = item ? (item.institution_code || '') : '';
        form.elements.institution_name.value = item ? (item.institution_name || '') : '';
        form.elements.institution_type.value = item ? (item.institution_type || 'shs') : 'shs';
        form.elements.email.value = item ? (item.email || '') : '';
        ['institution_code', 'institution_name', 'institution_type', 'email'].forEach(function (name) {
            if (name === 'institution_type') {
                form.elements[name].disabled = !isCreate;
            } else {
                form.elements[name].readOnly = !isCreate;
            }
        });
        form.elements.institution_code.required = isCreate;
        form.elements.institution_name.required = isCreate;
        const planName = item && item.subscription_plan || state.plans[0].name;
        if (planName && !Array.prototype.some.call(planSelect.options, function (option) {
            return option.value === planName;
        })) {
            const option = document.createElement('option');
            option.value = planName;
            option.textContent = planName;
            option.dataset.currentPlan = 'true';
            planSelect.add(option);
        }
        planSelect.value = planName;
        form.elements.subscription_expires_at.value = isRenew
            ? suggestRenewalDate(item)
            : (item ? String(item.subscription_expires_at || '').slice(0, 10) : suggestPlanDate(state.plans[0]));
        form.elements.status.value = item ? (item.status || (item.institution_status || 'active')) : 'active';
        form.elements.status.disabled = isRenew;
        document.querySelector('.subs-status-field').hidden = false;
        if (item) {
            setInstitutionType(form.elements.institution_type, item.institution_type || 'shs');
            state.verifiedInstitutionCode = normalizeInstitutionCode(item.institution_code);
            setCodeStatus('Institution details loaded.', 'success');
        } else {
            setCodeStatus('', '');
        }
        applySelectedPlan();
        if (item && !findPlan(planName)) {
            form.elements.max_students.value = Number(item.max_students) || 0;
            form.elements.max_teachers.value = Number(item.max_teachers) || 0;
        }
        document.getElementById('subsFormError').hidden = true;
        document.getElementById('subsSubmit').disabled = false;
        dialog.dataset.mode = mode;
        dialog.showModal();
    }

    async function verifyInstitutionCode() {
        const form = document.getElementById('subsForm');
        const input = form.elements.institution_code;
        const code = normalizeInstitutionCode(input.value);
        const button = document.getElementById('subsVerifyCodeBtn');
        const mode = document.getElementById('subsDialog').dataset.mode;

        if (!code) {
            state.verifiedInstitutionCode = '';
            setCodeStatus('Enter an institution code to verify.', 'error');
            input.focus();
            return;
        }

        button.disabled = true;
        button.textContent = 'Checking...';
        setCodeStatus('', '');
        try {
            const response = await InstitutionAPI.getAll({ q: code, include_all: 1, limit: 100 });
            const payload = response && response.data || response || {};
            const institutions = Array.isArray(payload.data)
                ? payload.data
                : (Array.isArray(payload.institutions) ? payload.institutions : []);
            const institution = institutions.find(function (entry) {
                return normalizeInstitutionCode(entry.institution_code) === code;
            });

            if (!institution) {
                if (mode !== 'create') {
                    throw new Error('No institution matches this code. Keep the existing institution code.');
                }
                state.verifiedInstitutionCode = code;
                setCodeStatus('Institution code is available.', 'success');
                return;
            }

            const currentId = Number(form.elements.institution_id.value);
            const matchedId = Number(institution.institution_id);
            if (mode !== 'create' && currentId !== matchedId) {
                throw new Error('This code belongs to a different institution.');
            }

            if (mode === 'create') {
                document.getElementById('subsDialog').dataset.mode = 'edit';
                document.getElementById('subsDialogTitle').textContent = 'Update subscription';
            }
            populateVerifiedInstitution(form, institution);
            if (mode === 'create') {
                form.elements.institution_id.value = institution.institution_id;
                form.elements.institution_code.required = false;
                form.elements.institution_name.required = false;
                form.elements.institution_code.readOnly = true;
                form.elements.institution_name.readOnly = true;
                form.elements.institution_type.disabled = true;
                form.elements.email.readOnly = true;
            }
            state.verifiedInstitutionCode = code;
            setCodeStatus('Institution verified. Details have been filled in.', 'success');
        } catch (error) {
            state.verifiedInstitutionCode = '';
            setCodeStatus(error.message || 'Could not verify institution code.', 'error');
        } finally {
            button.disabled = false;
            button.textContent = 'Verify';
        }
    }

    function populateVerifiedInstitution(form, institution) {
        form.elements.institution_code.value = institution.institution_code || '';
        form.elements.institution_name.value = institution.institution_name || '';
        setInstitutionType(form.elements.institution_type, institution.institution_type || 'shs');
        form.elements.email.value = institution.email || '';
        form.elements.status.value = institution.status || 'active';

        if (institution.subscription_plan) {
            const planSelect = form.elements.subscription_plan;
            const planName = institution.subscription_plan;
            if (!Array.prototype.some.call(planSelect.options, function (option) {
                return option.value === planName;
            })) {
                const option = document.createElement('option');
                option.value = planName;
                option.textContent = planName;
                option.dataset.currentPlan = 'true';
                planSelect.add(option);
            }
            planSelect.value = planName;
        }
        if (institution.subscription_expires_at) {
            form.elements.subscription_expires_at.value = String(institution.subscription_expires_at).slice(0, 10);
        }
        applySelectedPlan();
        if (!findPlan(form.elements.subscription_plan.value)) {
            form.elements.max_students.value = Number(institution.max_students) || 0;
            form.elements.max_teachers.value = Number(institution.max_teachers) || 0;
        }
    }

    function setInstitutionType(select, value) {
        const normalized = String(value || '').trim();
        if (normalized && !Array.prototype.some.call(select.options, function (option) {
            return option.value === normalized;
        })) {
            const option = document.createElement('option');
            option.value = normalized;
            option.textContent = normalized.replace(/_/g, ' ');
            option.dataset.currentType = 'true';
            select.add(option);
        }
        select.value = normalized;
    }

    function normalizeInstitutionCode(value) {
        return String(value || '').trim().toUpperCase();
    }

    function setCodeStatus(message, type) {
        const status = document.getElementById('subsCodeStatus');
        if (!status) return;
        status.textContent = message;
        status.className = 'subs-code-status' + (type ? ' ' + type : '');
    }

    async function submitForm(event) {
        event.preventDefault();
        if (state.busy) return;
        const form = event.currentTarget;
        const mode = document.getElementById('subsDialog').dataset.mode;
        const formData = new FormData(form);
        const id = Number(formData.get('institution_id'));
        const plan = findPlan(formData.get('subscription_plan'));
        if (mode === 'create' && state.verifiedInstitutionCode !== normalizeInstitutionCode(formData.get('institution_code'))) {
            showFormError('Verify the institution code before saving.');
            return;
        }
        const payload = {
            subscription_plan: formData.get('subscription_plan'),
            subscription_expires_at: formData.get('subscription_expires_at'),
            max_students: Number(formData.get('max_students')),
            max_teachers: Number(formData.get('max_teachers')),
        };
        if (mode === 'create') {
            payload.institution_code = formData.get('institution_code');
            payload.institution_name = formData.get('institution_name');
            payload.institution_type = formData.get('institution_type') || 'shs';
            payload.email = formData.get('email') || '';
            payload.status = 'active';
        } else if (mode === 'renew') {
            payload.end_date = payload.subscription_expires_at;
        } else {
            payload.status = formData.get('status');
        }
        if (!plan || !payload.subscription_expires_at) {
            showFormError('Choose a plan and a valid expiration date.');
            return;
        }

        setBusy(true);
        try {
            let saveResponse = null;
            if (mode === 'create') saveResponse = await SubscriptionAPI.create(payload);
            else if (mode === 'renew') await SubscriptionAPI.renew(id, { end_date: payload.end_date });
            else await SubscriptionAPI.update(id, payload);
            const institutionName = form.elements.institution_name.value || 'Institution';
            const created = saveResponse && saveResponse.data || {};
            const activityId = mode === 'create'
                ? (created.institution_id || created.id)
                : id;
            const activityType = mode === 'create'
                ? 'subscription_created'
                : (mode === 'renew' ? 'subscription_renewed' : 'subscription_updated');
            const activityVerb = mode === 'create'
                ? 'Created subscription for '
                : (mode === 'renew' ? 'Renewed subscription for ' : 'Updated subscription for ');
            logInstitutionActivity(activityType, activityVerb + institutionName, activityId);
            closeForm();
            notify(mode === 'create' ? 'Subscription created.' : (mode === 'renew' ? 'Subscription renewed.' : 'Subscription updated.'), 'success');
            await refresh();
        } catch (error) {
            showFormError(error.message || 'The subscription could not be saved.');
        } finally {
            setBusy(false);
        }
    }

    function applySelectedPlan() {
        const form = document.getElementById('subsForm');
        const plan = findPlan(form.elements.subscription_plan.value);
        if (!plan) return;
        form.elements.max_students.value = Number(plan.max_students) || 0;
        form.elements.max_teachers.value = Number(plan.max_teachers) || 0;
        if (document.getElementById('subsDialog').dataset.mode === 'create') {
            form.elements.subscription_expires_at.value = suggestPlanDate(plan);
        }
    }

    function closeForm() {
        const dialog = document.getElementById('subsDialog');
        if (dialog.open) dialog.close();
    }

    function showFormError(message) {
        const el = document.getElementById('subsFormError');
        el.textContent = message;
        el.hidden = false;
    }

    function setBusy(busy) {
        state.busy = busy;
        const submit = document.getElementById('subsSubmit');
        const create = document.getElementById('subsCreateBtn');
        if (submit) submit.disabled = busy;
        if (create) create.disabled = busy;
    }

    function logInstitutionActivity(activityType, description, institutionId) {
        if (typeof SuperadminActivityAPI === 'undefined') {
            console.error('Superadmin activity API is not available; institution activity was not logged.');
            return;
        }
        if (!institutionId) {
            console.error('Institution ID is missing; institution activity was not logged.');
            return;
        }
        SuperadminActivityAPI.log({
            activity_type: activityType,
            description: description,
            entity_type: 'institution',
            entity_id: Number(institutionId),
            severity: activityType === 'subscription_cancelled' ? 'warning' : 'info',
        }).catch(function (error) {
            console.error('Failed to log institution activity:', error);
        });
    }

    function findPlan(name) {
        return state.plans.find(function (plan) { return plan.name === name; });
    }

    function suggestRenewalDate(item) {
        const oldDate = new Date(String(item.subscription_expires_at || '').slice(0, 10) + 'T00:00:00');
        const base = oldDate.getTime() > Date.now() ? oldDate : new Date();
        const plan = findPlan(item.subscription_plan) || state.plans[0];
        return addMonths(base, durationMonths(plan));
    }

    function suggestPlanDate(plan) { return addMonths(new Date(), durationMonths(plan)); }
    function addMonths(date, months) {
        const value = new Date(date.getFullYear(), date.getMonth(), date.getDate());
        value.setMonth(value.getMonth() + months);
        return value.getFullYear() + '-' + String(value.getMonth() + 1).padStart(2, '0') + '-' + String(value.getDate()).padStart(2, '0');
    }
    function durationMonths(plan) {
        const duration = String(plan.duration || '');
        const match = duration.match(/(\d+)\s*month/i);
        if (match) return Math.max(1, Number(match[1]));
        const year = duration.match(/(\d+)\s*year/i);
        return year ? Math.max(1, Number(year[1]) * 12) : 12;
    }
    function formatDate(value) {
        if (!value) return '—';
        const date = new Date(String(value).slice(0, 10) + 'T00:00:00');
        return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString();
    }
    function formatAmount(value) {
        const amount = Number(value);
        return Number.isFinite(amount) ? amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '0.00';
    }
    function debounce(callback, delay) {
        let timer;
        return function () {
            const args = arguments;
            clearTimeout(timer);
            timer = setTimeout(function () { callback.apply(null, args); }, delay);
        };
    }
    function notify(message, type) {
        if (typeof showToast === 'function') showToast(message, type || 'info');
        else window.alert(message);
    }
    function escapeHtml(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
})();
