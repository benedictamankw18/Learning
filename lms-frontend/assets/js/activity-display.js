(function (root) {
    'use strict';

    const labels = {
        login: 'Signed in',
        logout: 'Signed out',
        profile_update: 'Updated your profile',
        password_change: 'Changed your password',
        password_changed: 'Changed your password',
        view_grades: 'Viewed grades',
        grade_view: 'Viewed a grade',
        view_attendance: 'Viewed attendance',
        assignment_submit: 'Submitted an assignment',
        view_child: 'Viewed student information',
        message_sent: 'Sent a message',
        fee_payment: 'Recorded a fee payment',
        document_view: 'Viewed a document',
    };

    function normalizeUserActivity(item) {
        item = item || {};
        const type = String(item.activity_type || 'activity').toLowerCase();
        let details = item.activity_details;

        if (typeof details === 'string') {
            try {
                details = JSON.parse(details);
            } catch (_) {
                details = null;
            }
        }

        return {
            activity_id: item.activity_id,
            activity_type: type,
            description: describeActivity(type, details),
            created_at: item.created_at,
        };
    }

    function describeActivity(type, details) {
        if (labels[type]) return labels[type];
        if (type !== 'api_access') return type.replace(/_/g, ' ');

        const method = String(details && details.method || '').toUpperCase();
        const endpoint = String(details && details.endpoint || '')
            .replace(/^https?:\/\/[^/]+/i, '')
            .split('?')[0]
            .replace(/\/+$/, '');

        if (/^\/api\/notification-preferences$/i.test(endpoint)) return 'Updated notification preferences';
        if (/^\/api\/auth\/sessions\/revoke-others$/i.test(endpoint)) return 'Signed out other devices';
        if (/^\/api\/auth\/sessions\/[^/]+$/i.test(endpoint) && method === 'DELETE') return 'Ended a signed-in session';
        if (/^\/api\/chat\/rooms\/[^/]+\/messages$/i.test(endpoint) && method === 'POST') return 'Sent a chat message';
        if (/^\/api\/chat\/rooms\/[^/]+\/report$/i.test(endpoint) && method === 'POST') return 'Reported a chat message';
        if (/^\/api\/chat\/messages\/[^/]+\/read$/i.test(endpoint) && method === 'PUT') return 'Marked a chat message as read';
        if (/^\/api\/chat\/rooms$/i.test(endpoint) && method === 'POST') return 'Started a chat conversation';
        if (/^\/api\/quiz-submissions\/[^/]+\/progress$/i.test(endpoint) && method === 'POST') return 'Saved quiz progress';
        if (/^\/api\/quiz-submissions\/[^/]+\/submit$/i.test(endpoint) && method === 'POST') return 'Submitted a quiz';
        if (/^\/api\/notifications$/i.test(endpoint) && method === 'POST') return 'Created a notification';

        if (method === 'POST') return 'Completed an action';
        if (method === 'PUT' || method === 'PATCH') return 'Updated information';
        if (method === 'DELETE') return 'Removed an item';
        return 'Used a portal feature';
    }

    const activityDisplay = { normalizeUserActivity: normalizeUserActivity };
    root.ActivityDisplay = activityDisplay;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = activityDisplay;
    }
})(typeof window !== 'undefined' ? window : globalThis);
