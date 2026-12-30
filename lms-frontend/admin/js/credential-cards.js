/**
 * Credential card generator (print/PDF via browser print).
 * Styled to match Tema Presec card layout, using Institution Settings
 * (school identity, branding assets, theme colors).
 */
(function () {
  'use strict';

  let settingsCache = null;
  let settingsPromise = null;

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function text(value) {
    const s = String(value == null ? '' : value).trim();
    return s || '—';
  }

  function trimText(value, max) {
    const s = String(value == null ? '' : value).trim();
    if (!s) return '';
    if (s.length <= max) return s;
    return s.slice(0, Math.max(0, max - 1)).trimEnd() + '…';
  }

  function safeColor(value, fallback) {
    const s = String(value || '').trim();
    return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(s) ? s : fallback;
  }

  function getAuth() {
    try { return JSON.parse(localStorage.getItem('auth') || 'null'); } catch (_) { return null; }
  }

  function getStoredUser() {
    if (typeof Auth !== 'undefined' && Auth && typeof Auth.getUser === 'function') {
      const authenticatedUser = Auth.getUser();
      if (authenticatedUser && typeof authenticatedUser === 'object') return authenticatedUser;
    }

    const auth = getAuth();
    const fromAuth = auth?.user;
    if (fromAuth && typeof fromAuth === 'object') return fromAuth;

    const keys = ['lms_user_data', 'lms_user', 'user', 'currentUser'];
    for (const key of keys) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          if (parsed.user && typeof parsed.user === 'object') return parsed.user;
          return parsed;
        }
      } catch (_) {}
    }
    return {};
  }

  function getInstitutionUUID() {
    try {
      if (window.InstitutionSettingsPage && typeof window.InstitutionSettingsPage.getInstitutionUUID === 'function') {
        const v = window.InstitutionSettingsPage.getInstitutionUUID();
        if (v) return v;
      }
    } catch (_) {}

    const auth = getAuth();
    const user = getStoredUser();
    const session = auth?.session || {};
    const roles = Array.isArray(user.roles) ? user.roles : [];
    const isSuperAdmin = !!(
      user.is_super_admin ||
      roles.includes('super_admin') ||
      user.role === 'super_admin' ||
      String(user.role_name || '').toLowerCase() === 'super_admin'
    );

    const candidates = [
      user.institution_id, user.institution_uuid, user.institutionUUID,
      session.institutionUUID, session.institution_uuid, session.institution_id,
      localStorage.getItem('institutionUUID'),
      localStorage.getItem('institution_uuid'),
      localStorage.getItem('institution_id'),
      localStorage.getItem('institutionId'),
    ];

    // Only super admins should fall back to the superadmin institution picker selection.
    // Reusing it for institution admins can point at a different institution (404/forbidden).
    if (isSuperAdmin) {
      candidates.push(localStorage.getItem('superadmin.institutions.selectedUuid'));
      candidates.push(localStorage.getItem('superadmin.institutions.selectedInstitutionId'));
    }

    for (const c of candidates) {
      const v = String(c || '').trim();
      if (v && v !== '0') return v;
    }
    return '';
  }

  function getApiOrigin() {
    const candidates = [
      (typeof API_BASE_URL !== 'undefined' ? API_BASE_URL : ''),
      window.API && (window.API.baseURL || window.API.baseUrl),
      window.API_BASE_URL,
      window.APP_CONFIG && (window.APP_CONFIG.API_BASE_URL || window.APP_CONFIG.apiBaseUrl),
    ];
    for (const c of candidates) {
      const v = String(c || '').trim().replace(/\/+$/, '');
      if (v) return v.replace(/\/api$/i, '');
    }
    if (typeof window !== 'undefined' && window.location && window.location.hostname) {
      const protocol = window.location.protocol === 'https:' ? 'https:' : 'http:';
      return `${protocol}//${window.location.hostname}:8081`;
    }
    return '';
  }

  function resolveAssetUrl(url) {
    const raw = String(url || '').trim();
    if (!raw) return '';
    if (/^(https?:)?\/\//i.test(raw) || raw.startsWith('data:') || raw.startsWith('blob:')) return raw;
    if (typeof window.resolveAssetUrl === 'function') {
      try {
        const resolved = window.resolveAssetUrl(raw);
        if (resolved) return resolved;
      } catch (_) {}
    }
    const base = getApiOrigin();
    if (!base) return raw;
    return raw.startsWith('/') ? (base + raw) : (base + '/' + raw);
  }

  async function loadInstitutionSettings(force) {
    if (!force && settingsCache) return settingsCache;
    if (settingsPromise) return settingsPromise;

    settingsPromise = (async () => {
      const user = getStoredUser();
      const fallback = {
        school_name: String(
          user.institution_name || user.school_name ||
          localStorage.getItem('superadmin.institutions.selectedName') ||
          'LMS'
        ).trim() || 'LMS',
        motto: '',
        vision: '',
        mission: '',
        logo_url: '',
        banner_url: '',
        theme_primary_color: '#102D52',
        theme_secondary_color: '#E0B44C',
      };

      const uuid = getInstitutionUUID();
      const api = typeof API !== 'undefined' ? API : window.API;
      const endpoints = typeof API_ENDPOINTS !== 'undefined' ? API_ENDPOINTS : window.API_ENDPOINTS;
      const institutionsEndpoint = endpoints && endpoints.INSTITUTIONS;
      if (!uuid || !api || typeof api.get !== 'function' || !institutionsEndpoint) {
        console.warn('Credential cards: missing institution UUID/API; using defaults.', {
          uuid: uuid || null,
          hasApi: !!api && typeof api.get === 'function',
          hasEndpoints: !!institutionsEndpoint
        });
        return fallback;
      }

      try {
        const res = await api.get(`${institutionsEndpoint}/${encodeURIComponent(uuid)}/settings`);
        let payload = (res && (res.data ?? res.settings ?? res)) || {};
        // Response::success(['data' => settings]) => { success, data: { data: {...settings...} } }
        if (payload && typeof payload === 'object' && !Array.isArray(payload) &&
            payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)) {
          payload = payload.data;
        }
        const settings = (payload && typeof payload === 'object' && !Array.isArray(payload)) ? payload : {};
        settingsCache = {
          school_name: String(settings.school_name || fallback.school_name || 'LMS').trim() || 'LMS',
          motto: String(settings.motto || '').trim(),
          vision: String(settings.vision || '').trim(),
          mission: String(settings.mission || '').trim(),
          logo_url: resolveAssetUrl(settings.logo_url || ''),
          banner_url: resolveAssetUrl(settings.banner_url || ''),
          theme_primary_color: safeColor(settings.theme_primary_color, fallback.theme_primary_color),
          theme_secondary_color: safeColor(settings.theme_secondary_color, fallback.theme_secondary_color),
        };
        return settingsCache;
      } catch (e) {
        console.warn('Credential cards: failed to load institution settings, using defaults.', e);
        // Don't cache failure; allow retry on next click.
        return fallback;
      } finally {
        settingsPromise = null;
      }
    })();

    return settingsPromise;
  }

  function normalizeFieldValue(row, field) {
    if (typeof field.get === 'function') return field.get(row);
    return row ? row[field.key] : '';
  }

  function fieldHtml(label, value, opts) {
    const cls = opts && opts.full ? 'field full' : 'field';
    return `
      <div class="${cls}">
        <div class="label">${esc(label)}</div>
        <div class="value">${esc(text(value))}</div>
      </div>`;
  }

  function getDefaultAssetUrl(relativePath) {
    try {
      if (typeof window !== 'undefined' && window.location) {
        return new URL(relativePath, window.location.href).href;
      }
    } catch (_) {}
    return relativePath;
  }

  function getDefaultLogoUrl() {
    return getDefaultAssetUrl('../assets/img/bgLogo.png');
  }

  function cardHtml(row, config, settings) {
    const primary = safeColor(settings.theme_primary_color, '#102D52');
    const secondary = safeColor(settings.theme_secondary_color, '#E0B44C');
    const schoolName = text(settings.school_name || 'LMS');
    const motto = trimText(settings.motto, 70);
    const vision = trimText(settings.vision, 95);
    const mission = trimText(settings.mission, 95);
    const logoUrl = String(settings.logo_url || '').trim() || getDefaultLogoUrl();
    const bannerUrl = logoUrl;

    const fullName = typeof config.name === 'function'
      ? config.name(row)
      : [row?.first_name, row?.last_name].filter(Boolean).join(' ');

    const fields = (config.fields || []).map((field) => {
      return fieldHtml(field.label, normalizeFieldValue(row, field), { full: !!field.full });
    }).join('');

    const logo = logoUrl
      ? `<img class="logo" src="${esc(logoUrl)}" alt="Logo" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'"><div class="logo-fallback" style="display:none">${esc(schoolName.slice(0, 1).toUpperCase())}</div>`
      : `<div class="logo-fallback">${esc(schoolName.slice(0, 1).toUpperCase())}</div>`;

    const watermark = bannerUrl
      ? `<div class="watermark" style="background-image:url('${esc(bannerUrl).replace(/'/g, "\\'")}')"></div>`
      : '';

    const mottoHtml = motto ? `<div class="motto">${esc(motto)}</div>` : '';
    const l = "";
    const w = "";
    const h = "";
    const identityRows = [];
    if (vision) identityRows.push(`<div class="identity-row"><span class="identity-label"> <span class="identity-value">${esc(l)}</span></span></div>`);
    if (mission) identityRows.push(`<div class="identity-row"><span class="identity-label"> <span class="identity-value">${esc(w)}</span></span></div>`);
    if (motto) identityRows.push(`<div class="identity-row"><span class="identity-label"> <span class="identity-value">${esc(motto)}</span></span></div>`);
    const identityHtml = identityRows.length ? `<div class="identity">${identityRows.join('')}</div>` : '';

    return `
      <article class="card" style="--primary:${esc(primary)};--secondary:${esc(secondary)};">
        <div class="card-header">
          <div class="header-accent"></div>
          ${logo}
          <div class="school">
            <div class="school-name">${esc(schoolName)}</div>
            <div class="card-type">${esc(config.subtitle || 'Credential Card')}</div>
          </div>
        </div>
        <!-- ${mottoHtml} -->
        <div class="card-body">
          ${watermark}
          <div class="body-content">
            <div class="name-label">FULL NAME</div>
            <div class="name">${esc(text(fullName))}</div>
            <div class="divider"></div>
            <div class="fields">${fields}</div>
          </div>
        </div>
        ${identityHtml}
        <div class="bottom-accent"></div>
      </article>`;
  }

  async function open(config) {
    const rows = Array.isArray(config?.rows) ? config.rows : [];
    if (!rows.length) {
      if (window.showToast) window.showToast('No records available for credential cards.', 'warning');
      else if (window.showAlertModal) { window.showAlertModal('No records available for credential cards.', 'Notice'); }
      return;
    }

    const settings = await loadInstitutionSettings(true);
    const title = config.title || 'Credential Cards';
    const subtitle = config.subtitle || 'Credential Card';
    const generatedAt = new Date().toLocaleString();
    const primary = safeColor(settings.theme_primary_color, '#102D52');
    const secondary = safeColor(settings.theme_secondary_color, '#E0B44C');

    const cards = rows.map((row) => cardHtml(row, { ...config, subtitle }, settings)).join('');
    const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>${esc(title)}</title>
  <style>
    @page { size: A4 portrait; margin: 8mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #142B45; background: #fff; }
    .toolbar { padding: 10px 12px; border-bottom: 1px solid #dbe3ee; display: flex; gap: 8px; align-items: center; position: sticky; top: 0; background: #fff; z-index: 10; }
    .toolbar button { border: 1px solid ${esc(primary)}; background: ${esc(primary)}; color: #fff; padding: 8px 12px; border-radius: 6px; cursor: pointer; font-size: 13px; }
    .toolbar .muted { color: #5b6b7f; font-size: 12px; }
    .meta { padding: 10px 12px 0; }
    .meta h1 { margin: 0; font-size: 18px; color: ${esc(primary)}; }
    .meta p { margin: 4px 0 0; color: #5b6b7f; font-size: 12px; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 3.5mm; padding: 10px 0 0; }
    .card { border: 1.2px solid var(--primary); border-radius: 10px; min-height: 40mm; break-inside: avoid; page-break-inside: avoid; position: relative; overflow: hidden; background: #fff; padding: 0 0 9px; }
    .card-header { background: var(--primary); color: #fff; padding: 8px 10px 8px 14px; min-height: 18mm; display: flex; align-items: center; gap: 10px; position: relative; }
    .header-accent { position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: var(--secondary); }
    .logo { width: 16mm; height: 16mm; object-fit: contain; border-radius: 4px; background: rgba(255,255,255,.1); flex: 0 0 auto; }
    .logo-fallback { width: 16mm; height: 16mm; border-radius: 50%; background: rgba(255,255,255,.18); color: #fff; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 18px; flex: 0 0 auto; border: 1px solid rgba(255,255,255,.25); }
    .school-name { font-size: 14px; font-weight: 700; line-height: 1.2; text-transform: uppercase; letter-spacing: .2px; }
    .card-type { font-size: 8.5px; font-weight: 700; letter-spacing: .5px; margin-top: 4px; text-transform: uppercase; opacity: .95; }
    .motto { padding: 4px 10px 0; font-size: 9px; color: #4f6074; font-style: italic; min-height: 10px; }
    .card-body { position: relative; padding: 7px 10px 2px; min-height: 31mm; }
    .watermark { position: absolute; right: 5mm; top: 2mm; width: 32mm; height: 36mm; background-repeat: no-repeat; background-position: center; background-size: contain; opacity: .12; pointer-events: none; }
    .body-content { position: relative; z-index: 1; }
    .name-label, .label { font-size: 7.5px; color: #63748A; font-weight: 700; text-transform: uppercase; letter-spacing: .2px; margin-bottom: 2px; }
    .name { font-size: 14px; font-weight: 700; color: #142B45; line-height: 1.2; margin-bottom: 5px; min-height: 15px; }
    .divider { height: 1px; background: #E3E9F0; margin: 2px 0 6px; }
    .fields { display: grid; grid-template-columns: 1fr 1fr; gap: 5px 10px; }
    .field.full { grid-column: 1 / -1; }
    .value { font-size: 11px; color: #142B45; line-height: 1.25; word-break: break-word; min-height: 12px; }
      .identity {
          padding: 0 10px;
          margin-top: auto;
          bottom: 0;
          display: flex;
          flex-direction: column;
          gap: 2px;
          align-items: center;
          justify-content: center;
          text-align: center;
      }
    .identity-row { font-size: 7.5px; line-height: 1.25; color: #4f6074; margin-top: 2px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; align-items: center; justify-content: center; text-align: center;}
    .identity-label { font-weight: 700; color: var(--primary); align-items: center; justify-content: center; text-align: center; display: inline-flex; gap: 2px; }
    .bottom-accent { position: absolute; left: 5mm; right: 5mm; bottom: 2mm; height: 1mm; background: var(--secondary); border-radius: 1mm; }
    @media print {
      .toolbar { display: none !important; }
      .meta { padding-top: 0; }
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <button onclick="window.print()">Print / Save as PDF</button>
    <span class="muted">${esc(String(rows.length))} card(s) • ${esc(generatedAt)}</span>
  </div>
  <div class="meta">
    <h1>${esc(title)}</h1>
    <p>${esc(text(settings.school_name || 'LMS'))} • ${esc(subtitle)}</p>
  </div>
  <div class="grid">${cards}</div>
</body>
</html>`;

    const win = window.open('', '_blank');
    if (!win) {
      if (window.showToast) window.showToast('Popup blocked. Allow popups to generate credential cards.', 'warning');
      else if (window.showAlertModal) { window.showAlertModal('Popup blocked. Allow popups to generate credential cards.', 'Popup Blocked'); }
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.focus();
  }

  window.CredentialCards = { open, loadInstitutionSettings, escapeHtml: esc };
})();
