/**
 * Credential card generator (print/PDF via browser print).
 * Used by admin Students/Teachers/Users pages.
 */
(function () {
  'use strict';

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

  function getInstitutionName() {
    try {
      const auth = JSON.parse(localStorage.getItem('auth') || 'null');
      const candidates = [
        auth?.user?.institution_name,
        auth?.user?.school_name,
        auth?.institution?.name,
        auth?.institution_name,
      ];
      for (const c of candidates) {
        if (String(c || '').trim()) return String(c).trim();
      }
    } catch (_) {}
    return 'LMS';
  }

  function getLogoUrl() {
    try {
      const auth = JSON.parse(localStorage.getItem('auth') || 'null');
      const candidates = [
        auth?.user?.institution_logo_url,
        auth?.user?.logo_url,
        auth?.institution?.logo_url,
        auth?.institution?.logo,
      ];
      for (const c of candidates) {
        const v = String(c || '').trim();
        if (v) return v;
      }
    } catch (_) {}
    return '';
  }

  function normalizeFieldValue(row, field) {
    if (typeof field.get === 'function') return field.get(row);
    const v = row ? row[field.key] : '';
    return v;
  }

  function cardHtml(row, config, institutionName, logoUrl) {
    const fullName = typeof config.name === 'function'
      ? config.name(row)
      : [row?.first_name, row?.last_name].filter(Boolean).join(' ');
    const rows = (config.fields || []).map((field) => {
      const value = text(normalizeFieldValue(row, field));
      return `
        <div class="field">
          <div class="label">${esc(field.label)}</div>
          <div class="value">${esc(value)}</div>
        </div>`;
    }).join('');

    const logo = logoUrl
      ? `<img class="logo" src="${esc(logoUrl)}" alt="Logo" onerror="this.style.display='none'">`
      : `<div class="logo-fallback">${esc((institutionName || 'LMS').slice(0, 1).toUpperCase())}</div>`;

    return `
      <article class="card">
        <div class="card-top">
          ${logo}
          <div class="school">
            <div class="school-name">${esc(institutionName || 'LMS')}</div>
            <div class="card-type">${esc(config.subtitle || 'Credential Card')}</div>
          </div>
        </div>
        <div class="name">${esc(text(fullName))}</div>
        <div class="fields">${rows}</div>
        <div class="card-foot">${esc(config.footer || '')}</div>
      </article>`;
  }

  function open(config) {
    const rows = Array.isArray(config?.rows) ? config.rows : [];
    if (!rows.length) {
      if (window.showToast) window.showToast('No records available for credential cards.', 'warning');
      else alert('No records available for credential cards.');
      return;
    }

    const institutionName = config.institutionName || getInstitutionName();
    const logoUrl = config.logoUrl || getLogoUrl();
    const title = config.title || 'Credential Cards';
    const subtitle = config.subtitle || 'Credential Card';
    const generatedAt = new Date().toLocaleString();

    const cards = rows.map((row) => cardHtml(row, { ...config, subtitle }, institutionName, logoUrl)).join('');
    const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>${esc(title)}</title>
  <style>
    @page { size: A4 portrait; margin: 8mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #142b45; background: #fff; }
    .toolbar { padding: 10px 12px; border-bottom: 1px solid #dbe3ee; display: flex; gap: 8px; align-items: center; position: sticky; top: 0; background: #fff; }
    .toolbar button { border: 1px solid #1f4b7a; background: #1f4b7a; color: #fff; padding: 8px 12px; border-radius: 6px; cursor: pointer; font-size: 13px; }
    .toolbar .muted { color: #5b6b7f; font-size: 12px; }
    .meta { padding: 10px 12px 0; }
    .meta h1 { margin: 0; font-size: 18px; }
    .meta p { margin: 4px 0 0; color: #5b6b7f; font-size: 12px; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 4mm; padding: 10px 0 0; }
    .card { border: 1px solid #cfd9e6; border-radius: 10px; padding: 10px; min-height: 64mm; break-inside: avoid; page-break-inside: avoid; position: relative; overflow: hidden; background: linear-gradient(180deg, #fbfdff 0%, #ffffff 100%); }
    .card-top { display: flex; gap: 8px; align-items: center; margin-bottom: 8px; padding-bottom: 8px; border-bottom: 2px solid #e0b44c; }
    .logo { width: 34px; height: 34px; object-fit: contain; border-radius: 50%; background: #fff; border: 1px solid #e5eaf1; }
    .logo-fallback { width: 34px; height: 34px; border-radius: 50%; background: #102d52; color: #fff; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 14px; }
    .school-name { font-size: 11px; font-weight: 700; color: #102d52; line-height: 1.2; }
    .card-type { font-size: 9px; color: #63748a; text-transform: uppercase; letter-spacing: .4px; margin-top: 2px; }
    .name { font-size: 14px; font-weight: 700; color: #102d52; margin-bottom: 8px; line-height: 1.2; min-height: 16px; }
    .fields { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 10px; }
    .field { min-width: 0; }
    .label { font-size: 8px; color: #63748a; font-weight: 700; text-transform: uppercase; letter-spacing: .2px; margin-bottom: 2px; }
    .value { font-size: 10px; color: #142b45; line-height: 1.25; word-break: break-word; }
    .card-foot { position: absolute; left: 10px; right: 10px; bottom: 8px; border-top: 1px solid #edf2f7; padding-top: 4px; font-size: 8px; color: #6a7a8d; }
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
    <p>${esc(institutionName)} • ${esc(subtitle)}</p>
  </div>
  <div class="grid">${cards}</div>
</body>
</html>`;

    const win = window.open('', '_blank');
    if (!win) {
      if (window.showToast) window.showToast('Popup blocked. Allow popups to generate credential cards.', 'warning');
      else alert('Popup blocked. Allow popups to generate credential cards.');
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.focus();
  }

  window.CredentialCards = { open, escapeHtml: esc };
})();
