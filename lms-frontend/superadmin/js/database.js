(function () {
    'use strict';

    document.addEventListener('page:loaded', function (event) {
        if (event.detail && event.detail.page === 'database') initDatabasePage();
    });

    function initDatabasePage() {
        const root = document.querySelector('.database-page');
        if (!root || root.dataset.initialized === '1') return;
        root.dataset.initialized = '1';

        root.querySelector('#dbCreateBackup').addEventListener('click', createBackup);
        root.querySelector('#dbScheduleBackup').addEventListener('click', openSchedule);
        root.querySelector('#dbViewBackups').addEventListener('click', function () {
            root.querySelector('.backup-history').scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        root.querySelector('#dbRestoreBackup').addEventListener('click', function () {
            notify('Choose Restore on the backup you want in Recent Backups.', 'info');
            root.querySelector('.backup-history').scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        root.querySelector('#dbImportSql').addEventListener('click', function () {
            root.querySelector('#dbSqlFile').click();
        });
        root.querySelector('#dbSqlFile').addEventListener('change', importSqlFile);
        root.querySelector('#dbReset').addEventListener('click', resetDatabase);
        root.querySelectorAll('[data-db-maintenance]').forEach(function (button) {
            button.addEventListener('click', function () {
                runMaintenance(button.dataset.dbMaintenance);
            });
        });
        root.querySelector('#dbScheduleCancel').addEventListener('click', function () {
            root.querySelector('#dbScheduleDialog').close();
        });
        root.querySelector('#dbScheduleForm').addEventListener('submit', saveSchedule);
        root.querySelector('#dbBackupRows').addEventListener('click', handleBackupAction);

        refresh();
    }

    async function refresh() {
        await Promise.all([loadStats(), loadBackups()]);
    }

    async function loadStats() {
        const status = document.getElementById('dbConnectionStatus');
        try {
            const response = await DatabaseManagementAPI.getStats();
            const stats = response.data || {};
            document.getElementById('dbSizeValue').textContent = formatBytes(stats.database_size_bytes);
            document.getElementById('dbTableCount').textContent = String(Number(stats.table_count) || 0);
            document.getElementById('dbBackupCount').textContent = String(Number(stats.backup_count) || 0);
            document.getElementById('dbLastBackup').textContent = stats.last_backup
                ? formatDate(stats.last_backup.created_at)
                : 'Never';
            status.textContent = 'Connected';
            status.classList.add('connected');
            status.classList.remove('disconnected');
        } catch (error) {
            status.textContent = 'Connection unavailable';
            status.classList.add('disconnected');
            status.classList.remove('connected');
            notify('Could not load database statistics: ' + error.message, 'error');
        }
    }

    async function loadBackups() {
        const body = document.getElementById('dbBackupRows');
        body.innerHTML = '<tr><td colspan="5" class="db-history-message">Loading backup history…</td></tr>';
        try {
            const response = await DatabaseManagementAPI.getBackups();
            const backups = Array.isArray(response.data) ? response.data : [];
            let schedule;
            try {
                const scheduleResponse = await DatabaseManagementAPI.getSchedule();
                schedule = scheduleResponse.data || {};
            } catch (error) {
                schedule = { error: error.message || 'Schedule is unavailable.' };
            }
            renderBackups(backups, schedule);
            document.getElementById('dbLastBackup').textContent = backups.length
                ? formatDate(backups[0].created_at)
                : 'Never';
        } catch (error) {
            body.innerHTML = '<tr><td colspan="5" class="db-history-message db-history-error">Could not load backup history: ' +
                escapeHtml(error.message) + '</td></tr>';
        }
    }

    function renderBackups(backups, schedule) {
        const body = document.getElementById('dbBackupRows');
        const rows = [];

        if (schedule && schedule.error) {
            rows.push('<tr class="backup-schedule-row">' +
                '<td>Automatic backup schedule</td>' +
                '<td colspan="3">Schedule unavailable: ' + escapeHtml(schedule.error) + '</td>' +
                '<td>—</td></tr>');
        } else if (schedule && schedule.enabled) {
            const nextRun = schedule.next_run_label
                ? 'Next run: ' + escapeHtml(schedule.next_run_label) + ' ' + escapeHtml(schedule.timezone || '')
                : 'Next run time unavailable';
            const status = schedule.next_run_due ? 'Due' : 'Scheduled';
            rows.push('<tr class="backup-schedule-row">' +
                '<td>Automatic backup schedule</td>' +
                '<td>Daily at ' + escapeHtml(schedule.time) + ' ' + escapeHtml(schedule.timezone || '') +
                    '<br>' + nextRun + '</td>' +
                '<td>—</td>' +
                '<td><span class="backup-status status-pending">' + status + '</span></td>' +
                '<td>—</td></tr>');
        }

        if (!backups.length && !rows.length) {
            body.innerHTML = '<tr><td colspan="5" class="db-history-message">No backup history available</td></tr>';
            return;
        }
        if (!backups.length) {
            rows.push('<tr><td colspan="5" class="db-history-message">No completed backups available</td></tr>');
        } else {
            rows.push.apply(rows, backups.map(function (backup) {
                return '<tr>' +
                '<td>' + escapeHtml(backup.name) + '</td>' +
                '<td>' + escapeHtml(formatDate(backup.created_at)) + '</td>' +
                '<td>' + escapeHtml(formatBytes(backup.size_bytes)) + '</td>' +
                '<td><span class="backup-status status-success">' + escapeHtml(backup.status || 'complete') + '</span></td>' +
                '<td><div class="backup-table-actions">' +
                    '<button type="button" class="btn-restore" data-backup-action="restore" data-name="' + escapeHtml(backup.name) + '">Restore</button>' +
                    '<button type="button" class="btn-download" data-backup-action="download" data-name="' + escapeHtml(backup.name) + '">Download</button>' +
                    '<button type="button" class="btn-delete" data-backup-action="delete" data-name="' + escapeHtml(backup.name) + '">Delete</button>' +
                '</div></td>' +
            '</tr>';
            }));
        }
        body.innerHTML = rows.join('');
    }

    async function createBackup() {
        await withBusyButton(document.getElementById('dbCreateBackup'), async function () {
            await withExtendedTimeout(async function () {
                await DatabaseManagementAPI.createBackup();
            });
            notify('Database backup created.', 'success');
            await refresh();
        }, 'Creating backup…');
    }

    async function handleBackupAction(event) {
        const button = event.target.closest('button[data-backup-action]');
        if (!button) return;
        const action = button.dataset.backupAction;
        const name = button.dataset.name;

        if (action === 'download') {
            try {
                await DatabaseManagementAPI.downloadBackup(name);
            } catch (error) {
                notify('Could not download backup: ' + error.message, 'error');
            }
            return;
        }
        if (action === 'restore') {
            const confirmation = window.prompt('This replaces the current database. Type RESTORE DATABASE to continue.');
            if (confirmation !== 'RESTORE DATABASE') return;
            await withBusyButton(button, async function () {
                await withExtendedTimeout(function () {
                    return DatabaseManagementAPI.restoreBackup(name, confirmation);
                });
                notify('Database restored. A pre-restore safety backup was created.', 'success');
                await refresh();
            }, 'Restoring…');
            return;
        }
        if (action === 'delete') {
            if (!window.confirm('Permanently delete backup ' + name + '?')) return;
            await withBusyButton(button, async function () {
                await DatabaseManagementAPI.deleteBackup(name);
                notify('Backup deleted.', 'success');
                await refresh();
            }, 'Deleting…');
        }
    }

    async function importSqlFile(event) {
        const input = event.currentTarget;
        const file = input.files && input.files[0];
        input.value = '';
        if (!file) return;
        if (file.size > 100 * 1024 * 1024) {
            notify('SQL import must not exceed 100 MB.', 'error');
            return;
        }
        const confirmation = window.prompt('This replaces the current database. Type RESTORE DATABASE to continue.');
        if (confirmation !== 'RESTORE DATABASE') return;

        const formData = new FormData();
        formData.append('backup_file', file);
        formData.append('confirmation', confirmation);
        await withBusyButton(document.getElementById('dbImportSql'), async function () {
            await withExtendedTimeout(function () {
                return DatabaseManagementAPI.restoreUpload(formData);
            });
            notify('SQL import completed. A pre-restore safety backup was created.', 'success');
            await refresh();
        }, 'Importing…');
    }

    async function runMaintenance(operation) {
        const labels = {
            optimize: 'Optimize all database tables?',
            compact: 'Compact all database tables? This may rebuild and lock tables.',
            analyze: 'Analyze all database tables?',
            repair: 'Repair all database tables?',
        };
        let confirmation;
        if (operation === 'clean_logs') {
            confirmation = window.prompt('Logs older than 90 days will be deleted after a safety backup. Type CLEAN LOGS to continue.');
            if (confirmation !== 'CLEAN LOGS') return;
        } else if (!window.confirm(labels[operation] || 'Run database maintenance?')) {
            return;
        }

        const button = document.querySelector('[data-db-maintenance="' + operation + '"]');
        await withBusyButton(button, async function () {
            const response = await withExtendedTimeout(function () {
                return DatabaseManagementAPI.maintenance(operation, confirmation);
            });
            const result = response.data || {};
            const tableResults = Array.isArray(result.tables) ? result.tables : [];
            const failures = tableResults.filter(function (table) { return table.status === 'error'; });
            const unsupported = tableResults.filter(function (table) { return table.status === 'unsupported'; });
            notify(
                operation === 'clean_logs'
                    ? 'Old logs removed. A pre-cleanup safety backup was created.'
                    : operation.charAt(0).toUpperCase() + operation.slice(1) + ' processed ' +
                        tableResults.length + ' tables; ' + failures.length + ' failed; ' +
                        unsupported.length + ' unsupported by their storage engines.',
                failures.length ? 'error' : (unsupported.length ? 'warning' : 'success')
            );
            await refresh();
        }, 'Working…');
    }

    async function resetDatabase() {
        const confirmation = window.prompt(
            'Reset is irreversible. A backup will be created first; all application data except schema, roles, permissions, settings, and superadmin accounts will be cleared. Type RESET DATABASE to continue.'
        );
        if (confirmation !== 'RESET DATABASE') return;

        await withBusyButton(document.getElementById('dbReset'), async function () {
            await withExtendedTimeout(function () {
                return DatabaseManagementAPI.reset(confirmation);
            });
            notify('Database reset completed. The pre-reset safety backup is available in Recent Backups.', 'success');
            await refresh();
        }, 'Resetting…');
    }

    async function openSchedule() {
        const dialog = document.getElementById('dbScheduleDialog');
        const form = document.getElementById('dbScheduleForm');
        try {
            const response = await DatabaseManagementAPI.getSchedule();
            const schedule = response.data || {};
            form.elements.enabled.checked = Boolean(schedule.enabled);
            form.elements.time.value = schedule.time || '02:00';
            form.elements.retention_days.value = Number(schedule.retention_days) || 14;
            dialog.showModal();
        } catch (error) {
            notify('Could not load backup schedule: ' + error.message, 'error');
        }
    }

    async function saveSchedule(event) {
        event.preventDefault();
        const form = event.currentTarget;
        const button = document.getElementById('dbScheduleSave');
        await withBusyButton(button, async function () {
            const response = await DatabaseManagementAPI.saveSchedule({
                enabled: form.elements.enabled.checked,
                time: form.elements.time.value,
                retention_days: Number(form.elements.retention_days.value),
            });
            document.getElementById('dbScheduleDialog').close();
            const schedule = response.data || {};
            const nextRunMessage = schedule.enabled && schedule.next_run_label
                ? ' Next run: ' + schedule.next_run_label + ' ' + (schedule.timezone || '') + '.'
                : '';
            notify('Daily backup schedule saved.' + nextRunMessage, 'success');
            await loadBackups();
            await loadStats();
        }, 'Saving…');
    }

    async function withBusyButton(button, action, label) {
        if (!button || button.disabled) return;
        const original = button.innerHTML;
        button.disabled = true;
        button.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> ' + escapeHtml(label);
        try {
            await action();
        } catch (error) {
            notify(error.message || 'Database operation failed.', 'error');
        } finally {
            button.disabled = false;
            button.innerHTML = original;
        }
    }

    async function withExtendedTimeout(action) {
        const previousTimeout = API.timeout;
        API.timeout = 5 * 60 * 1000;
        try {
            return await action();
        } finally {
            API.timeout = previousTimeout;
        }
    }

    function formatBytes(value) {
        const bytes = Number(value) || 0;
        if (bytes < 1024) return bytes + ' B';
        const units = ['KB', 'MB', 'GB', 'TB'];
        let amount = bytes / 1024;
        let unit = units[0];
        for (let index = 1; amount >= 1024 && index < units.length; index += 1) {
            amount /= 1024;
            unit = units[index];
        }
        return amount.toFixed(1) + ' ' + unit;
    }

    function formatDate(value) {
        if (!value) return 'Never';
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
    }

    function escapeHtml(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function notify(message, type) {
        if (typeof window.showToast === 'function') {
            window.showToast(message, type || 'info');
            return;
        }
        console[type === 'error' ? 'error' : 'info'](message);
    }
})();
