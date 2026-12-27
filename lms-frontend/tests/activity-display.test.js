const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeUserActivity } = require('../assets/js/activity-display.js');

test('formats login and logout records as readable activity', () => {
    assert.equal(
        normalizeUserActivity({ activity_type: 'login' }).description,
        'Signed in'
    );
    assert.equal(
        normalizeUserActivity({ activity_type: 'logout' }).description,
        'Signed out'
    );
});

test('maps common API events to friendly descriptions and omits internal details', () => {
    const preferenceUpdate = normalizeUserActivity({
        activity_type: 'api_access',
        activity_details: '{"method":"PUT","endpoint":"/api/notification-preferences"}',
        ip_address: '172.20.0.1',
    });
    const sessionRemoval = normalizeUserActivity({
        activity_type: 'api_access',
        activity_details: '{"method":"DELETE","endpoint":"/api/auth/sessions/451"}',
    });
    const chatMessage = normalizeUserActivity({
        activity_type: 'api_access',
        activity_details: {
            method: 'POST',
            endpoint: '/api/chat/rooms/123/messages',
        },
    });

    assert.equal(preferenceUpdate.description, 'Updated notification preferences');
    assert.equal(sessionRemoval.description, 'Ended a signed-in session');
    assert.equal(chatMessage.description, 'Sent a chat message');
    assert.equal(Object.prototype.hasOwnProperty.call(preferenceUpdate, 'ip_address'), false);
    assert.equal(sessionRemoval.description.includes('/api/'), false);
});
