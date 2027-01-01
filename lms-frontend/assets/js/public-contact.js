(function () {
    'use strict';

    function escapeHtml(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function splitValues(raw) {
        return String(raw || '')
            .split(/[\n,;]+/)
            .map((v) => v.trim())
            .filter(Boolean);
    }

    function setText(id, value, fallback) {
        const el = document.getElementById(id);
        if (!el) return;
        const text = String(value || '').trim();
        el.textContent = text || fallback;
    }

    function setMultiline(id, raw, fallback) {
        const el = document.getElementById(id);
        if (!el) return;
        const parts = splitValues(raw).length ? String(raw).split(/\n+/).map(s => s.trim()).filter(Boolean) : [];
        if (!parts.length) {
            el.textContent = fallback;
            return;
        }
        el.innerHTML = parts.map(escapeHtml).join('<br>');
    }

    function setEmails(id, raw, fallback) {
        const el = document.getElementById(id);
        if (!el) return;
        const emails = splitValues(raw);
        if (!emails.length) {
            el.textContent = fallback;
            return;
        }
        el.innerHTML = emails.map((email) => {
            const safe = escapeHtml(email);
            return `<a href="mailto:${safe}">${safe}</a>`;
        }).join('<br>');
    }

    function setEmailInline(id, raw, fallback) {
        const el = document.getElementById(id);
        if (!el) return;
        const emails = splitValues(raw);
        if (!emails.length) {
            el.textContent = fallback;
            return;
        }
        el.innerHTML = emails.map((email) => {
            const safe = escapeHtml(email);
            return `<a href="mailto:${safe}">${safe}</a>`;
        }).join(', ');
    }

    function safeUrl(url, allowRelative) {
        const raw = String(url || '').trim();
        if (!raw) return '';
        if (/^(https?:|mailto:)/i.test(raw)) return raw;
        if (allowRelative && /^(\/|assets\/|\.\/|\.\.\/)/.test(raw) && !raw.startsWith('//')) return raw;
        return '';
    }

    function socialLink(url, iconClass, bg, iconColor, label) {
        const href = safeUrl(url, false) || '#';
        const safeHref = escapeHtml(href);
        return `<a href="${safeHref}" class="social-link" style="background-color: ${bg};" aria-label="${escapeHtml(label)}" ${href === '#' ? 'onclick="return false;"' : 'target="_blank" rel="noopener noreferrer"'}><i class="${escapeHtml(iconClass)}" style="color: ${iconColor};"></i></a>`;
    }

    function getApiBases() {
        const bases = [];
        const add = (value) => {
            const normalized = String(value || '').trim().replace(/\/+$/, '');
            if (!normalized || normalized.toLowerCase() === 'auto') return;
            if (!bases.includes(normalized)) bases.push(normalized);
        };

        const configured = String((window.ENV_CONFIG && window.ENV_CONFIG.API_BASE_URL) || '').trim();
        configured.split(',').forEach(add);

        if (window.location && window.location.hostname) {
            const protocol = window.location.protocol === 'https:' ? 'https:' : 'http:';
            add(`${protocol}//${window.location.hostname}:8081`);
        }

        // Same-origin /api proxy fallback (e.g. frontend nginx proxy)
        bases.push('');
        return bases;
    }

    async function loadPublicContact() {
        const defaults = {
            contact_office_location: '',
            contact_phone: '',
            contact_hours: '',
            contact_support_email: '',
            contact_complaints_email: ''
        };

        let contact = { ...defaults };
        for (const base of getApiBases()) {
            try {
                const url = base ? `${base}/api/system/public-contact` : '/api/system/public-contact';
                const res = await fetch(url, { credentials: 'omit' });
                const json = await res.json().catch(() => ({}));
                if (res.ok && json && json.data) {
                    contact = { ...defaults, ...json.data };
                    break;
                }
            } catch (_) {
                // try next base
            }
        }

        const office = contact.contact_office_location || '';
        const phone = contact.contact_phone || '';
        const hours = contact.contact_hours || '';
        const support = contact.contact_support_email || '';
        const complaints = contact.contact_complaints_email || support;
        const primaryEmail = splitValues(support)[0] || splitValues(complaints)[0] || '';

        setMultiline('contactOfficeLocation', office, 'Office location not set');
        setMultiline('contactPhone', phone, 'Phone number not set');
        setMultiline('contactHours', hours, 'Working hours not set');
        setEmails('contactSupportEmail', support || complaints, 'Contact email not set');

        setText('footerContactAddress', office.replace(/\n+/g, ', '), 'Office location not set');
        setText('footerContactPhone', splitValues(phone).join(', '), 'Phone number not set');
        if (primaryEmail) {
            setEmailInline('footerContactEmail', primaryEmail, 'Contact email not set');
        } else {
            setEmailInline('footerContactEmail', '', 'Contact email not set');
        }

        // Policy contact boxes
        setEmailInline('policyContactEmail', complaints || support, 'Contact email not set');
        setText('policyContactPhone', splitValues(phone).join(', '), 'Phone number not set');
        setText('policyContactAddress', office.replace(/\n+/g, ', '), 'Office location not set');
    }

    async function loadPublicLanding() {
        const grid = document.getElementById('teamGrid');
        if (!grid) return;

        let team = [];
        for (const base of getApiBases()) {
            try {
                const url = base ? `${base}/api/system/public-landing` : '/api/system/public-landing';
                const res = await fetch(url, { credentials: 'omit' });
                const json = await res.json().catch(() => ({}));
                if (res.ok && json && json.data && Array.isArray(json.data.team_members)) {
                    team = json.data.team_members;
                    break;
                }
            } catch (_) {
                // try next base
            }
        }

        if (!team.length) {
            grid.innerHTML = `<div class="team-card fade-in"><div class="team-info"><h3>Team coming soon</h3><p class="team-role">Check back later</p></div></div>`;
            return;
        }

        grid.innerHTML = team.map((member, idx) => {
            const name = escapeHtml(member?.name || '');
            const role = escapeHtml(member?.role || '');
            const img = safeUrl(member?.image_url || '', true) || 'assets/img/OIP.png';
            const imgSafe = escapeHtml(img);
            const delay = (Math.min(idx, 8) + 1) * 0.1;
            const links = [];
            if (member?.linkedin_url) links.push(socialLink(member.linkedin_url, 'fab fa-linkedin-in', '#3491cf', '#fff', `${member.name} LinkedIn`));
            if (member?.twitter_url) links.push(socialLink(member.twitter_url, 'fab fa-twitter', '#3491cf', '#fff', `${member.name} Twitter`));
            if (member?.github_url) links.push(socialLink(member.github_url, 'fab fa-github', '#d1d1d1', '#000', `${member.name} GitHub`));
            if (member?.dribbble_url) links.push(socialLink(member.dribbble_url, 'fab fa-dribbble', '#ff33ee', '#fff', `${member.name} Dribbble`));
            if (member?.email) links.push(socialLink(`mailto:${String(member.email).trim()}`, 'fas fa-envelope', '#d1d1d1', '#000000', `Email ${member.name}`));

            return `
                <div class="team-card fade-in" style="animation-delay: ${delay}s">
                    <img src="${imgSafe}" alt="${name}" class="team-image" onerror="this.onerror=null;this.src='assets/img/OIP.png';">
                    <div class="team-info">
                        <h3>${name}</h3>
                        <p class="team-role">${role}</p>
                        ${links.length ? `<div class="team-social">${links.join('')}</div>` : ''}
                    </div>
                </div>
            `;
        }).join('');
    }

    document.addEventListener('DOMContentLoaded', () => {
        loadPublicContact();
        loadPublicLanding();
    });
})();
