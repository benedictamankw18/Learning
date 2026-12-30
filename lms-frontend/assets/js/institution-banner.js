/**
 * Institution banner helper.
 * Applies the institution banner image as the background of existing .welcome-banner
 * elements (preserving the role-specific welcome content/units inside).
 * Depends on globals: API, API_ENDPOINTS, API_BASE_URL, Auth.
 */
(function () {
  'use strict';

  let settingsCache = null;
  let settingsPromise = null;

  function getUser() {
    return typeof Auth !== 'undefined' && typeof Auth.getUser === 'function' ? Auth.getUser() : null;
  }

  function getInstitutionIdentifier() {
    const user = getUser();
    let sessionId = '';
    try {
      sessionId = window.sessionStorage ? (window.sessionStorage.getItem('institutionUUID') || '') : '';
    } catch (_) {}
    let localId = '';
    try {
      localId = window.localStorage ? (window.localStorage.getItem('institutionUUID') || '') : '';
    } catch (_) {}
    return String(
      user?.institution_uuid ||
      user?.institution?.uuid ||
      user?.institution_id ||
      sessionId ||
      localId
    ).trim();
  }

  function normalizeBase() {
    return typeof API_BASE_URL === 'string' ? API_BASE_URL.replace(/\/$/, '') : '';
  }

  function frontendOrigin() {
    try {
      return window.location && window.location.origin ? window.location.origin.replace(/\/$/, '') : '';
    } catch (_) {
      return '';
    }
  }

  function toFrontendAsset(path) {
    const origin = frontendOrigin();
    const normalized = path.startsWith('/') ? path : `/${path}`;
    return origin ? `${origin}${normalized}` : normalized;
  }

  function isStaticAssetPath(pathname) {
    return /^\/assets\//i.test(pathname) || /ghana-education-service\.png/i.test(pathname);
  }

  function resolveAssetUrl(path) {
    const raw = String(path || '').trim();
    if (!raw) return '';
    if (raw.startsWith('data:') || raw.startsWith('blob:')) return raw;

    // Absolute http(s) URL: redirect static /assets/... URLs mistakenly pointing at the API
    // origin back to the frontend origin (where static assets are served).
    if (/^https?:\/\//i.test(raw)) {
      try {
        const u = new URL(raw);
        const apiBase = normalizeBase();
        let apiOrigin = '';
        try { apiOrigin = apiBase ? new URL(apiBase).origin : ''; } catch (_) {}
        if (isStaticAssetPath(u.pathname) && (
          !apiOrigin ||
          u.origin === apiOrigin ||
          u.origin === 'http://localhost:8081' ||
          /ghana-education-service\.png/i.test(u.pathname)
        )) {
          return toFrontendAsset(`${u.pathname}${u.search}${u.hash}`);
        }
        return raw;
      } catch (_) {
        return raw;
      }
    }
    if (/^\/\//.test(raw)) return raw;

    // Relative paths: static /assets/... belong to the frontend; uploads/other paths to the API.
    const clean = raw.replace(/^\/+/, '');
    if (/^assets\//i.test(clean) || /ghana-education-service\.png/i.test(clean)) {
      return toFrontendAsset(clean);
    }
    const normalized = raw.startsWith('/') ? raw : `/${raw}`;
    const base = normalizeBase();
    return base ? `${base}${normalized}` : normalized;
  }

  function pickName(settings, user) {
    return String(
      settings?.name ||
      settings?.institution_name ||
      user?.institution_name ||
      user?.institution?.name ||
      'Institution'
    ).trim();
  }

  async function getSettings(force) {
    if (!force && settingsCache) return settingsCache;
    if (!force && settingsPromise) return settingsPromise;

    settingsPromise = (async () => {
      const id = getInstitutionIdentifier();
      if (!id || typeof API === 'undefined' || typeof API_ENDPOINTS === 'undefined') {
        return { logo_url: '', banner_url: '', name: pickName(null, getUser()) };
      }
      try {
        const res = await API.get(`${API_ENDPOINTS.INSTITUTIONS}/${encodeURIComponent(id)}/settings`);
        const s = (res && res.success && res.data)
          ? ((res.data.data && typeof res.data.data === 'object') ? res.data.data : res.data)
          : {};
        settingsCache = {
          logo_url: String(s.logo_url || '').trim(),
          banner_url: String(s.banner_url || '').trim(),
          name: pickName(s, getUser()),
          code: String(s.code || s.institution_code || '').trim(),
          motto: String(s.motto || '').trim(),
          date_format: String(s.date_format || '').trim(),
          time_format: String(s.time_format || '').trim(),
        };
        try {
          if (settingsCache.date_format) localStorage.setItem('lms_display_date_format', settingsCache.date_format);
          if (settingsCache.time_format) localStorage.setItem('lms_display_time_format', settingsCache.time_format);
        } catch (_) {}
        return settingsCache;
      } catch (e) {
        console.warn('InstitutionBanner: failed to load settings', e);
        return { logo_url: '', banner_url: '', name: pickName(null, getUser()), code: '', motto: '' };
      } finally {
        settingsPromise = null;
      }
    })();

    return settingsPromise;
  }

  function ensureStyles() {
    if (document.getElementById('institutionBannerStyles')) return;
    const style = document.createElement('style');
    style.id = 'institutionBannerStyles';
    style.textContent = `
      .welcome-banner.has-inst-banner{
        position:relative;
        min-height:140px;
        padding:2rem;
        border-radius:var(--border-radius);
        background-size:cover !important;
        background-position:center !important;
        background-repeat:no-repeat !important;
        overflow:hidden;
      }
      .welcome-banner.has-inst-banner::before{
        content:"";
        position:absolute;
        inset:0;
        background:linear-gradient(90deg, rgba(15,23,42,.72) 0%, rgba(15,23,42,.45) 45%, rgba(15,23,42,.20) 100%);
        pointer-events:none;
      }
      .welcome-banner.has-inst-banner > *{ position:relative; z-index:1; }
      .welcome-banner.has-inst-banner .welcome-content h2,
      .welcome-banner.has-inst-banner .welcome-content p,
      .welcome-banner.has-inst-banner .welcome-content strong,
      .welcome-banner.has-inst-banner .welcome-content span{ color:#fff !important; }
      .welcome-banner.has-inst-banner .welcome-illustration{
        opacity:1 !important;
        font-size:3.5rem;
        display:flex;
        align-items:center;
        justify-content:center;
      }
      .welcome-banner.has-inst-banner .welcome-illustration img{
        opacity:1 !important;
        max-width:100%;
      }
      #overview-section .welcome-banner.has-inst-banner{
        display:flex;
        align-items:center;
        justify-content:space-between;
        color:#fff;
        margin-bottom:2rem;
        box-shadow:var(--shadow-lg);
      }
      #overview-section .welcome-banner.has-inst-banner .welcome-content h2{
        font-size:1.75rem;
        font-weight:700;
        margin:0 0 .5rem;
      }
      #overview-section .welcome-banner.has-inst-banner .welcome-content p{
        margin:0;
        opacity:.95;
      }
      #overview-section .welcome-banner.has-inst-banner .welcome-illustration{
        opacity:1 !important;
        font-size:3.5rem;
        display:flex;
        align-items:center;
        justify-content:right;
        color:white;
      }
    `;
    document.head.appendChild(style);
  }

  function textOf(el) {
    return (el && el.textContent ? el.textContent : '').trim();
  }

  function syncAdminWelcomeUnits() {
    // Admin dashboard has no dedicated welcome JS; fill safe values from existing stats/Auth.
    const nameEl = document.getElementById('adminWelcomeName');
    if (nameEl) {
      const user = getUser();
      const name = String(user?.name || user?.full_name || user?.username || 'Admin').trim();
      if (name) nameEl.textContent = name;
    }
    const pending = document.getElementById('adminPendingBanner');
    const students = document.getElementById('adminStudentsBanner');
    const pendingSrc = document.getElementById('pendingTasks');
    const studentsSrc = document.getElementById('totalStudents');
    if (pending && pendingSrc) pending.textContent = textOf(pendingSrc) || '0';
    if (students && studentsSrc) students.textContent = textOf(studentsSrc) || '0';
  }

  function observeAdminStats() {
    const targets = ['pendingTasks', 'totalStudents']
      .map(id => document.getElementById(id))
      .filter(Boolean);
    if (!targets.length || typeof MutationObserver === 'undefined') return;
    const obs = new MutationObserver(() => syncAdminWelcomeUnits());
    targets.forEach(t => obs.observe(t, { childList: true, characterData: true, subtree: true }));
  }

  function getFallbackBannerUrl() {
    // Fallback banner (GES) for all users when institution has no banner uploaded.
    // Always served from the frontend origin (http://localhost:8082 locally), not the API (8081).
    return toFrontendAsset('assets/img/ghana-education-service.png');
  }

  function applyBannerToCourseCards(url) {
    if (!url) return;
    const imgs = document.querySelectorAll('.course-header img');
    imgs.forEach((img) => {
      const src = img.getAttribute('src') || '';
      if (src.includes('ghana-education-service.png') || img.dataset.instBannerApplied === '1') {
        img.src = url;
        img.dataset.instBannerApplied = '1';
        img.onerror = function () { this.onerror = null; this.src = getFallbackBannerUrl(); };
      }
    });
  }

  function applyLogoToWelcomeBanners(logoUrl) {
    const url = resolveAssetUrl(logoUrl);
    const illus = document.querySelectorAll('.welcome-banner .welcome-illustration');
    illus.forEach((el) => {
      if (!url) return;
      // Keep existing icon as fallback by storing it once.
      if (!el.dataset.originalIcon) el.dataset.originalIcon = el.innerHTML;
      const safeUrl = url.replace(/"/g, '&quot;');
      el.innerHTML = `<img src="${safeUrl}" alt="Institution logo" style="width:84px;height:84px;object-fit:contain;border-radius:14px;background:rgba(255,255,255,.92);padding:8px;box-shadow:0 4px 14px rgba(0,0,0,.18);" onerror="this.parentElement.innerHTML=this.parentElement.dataset.originalIcon||''">`;
    });
  }

  function applyToWelcomeBanners(bannerUrl, logoUrl) {
    const url = resolveAssetUrl(bannerUrl) || getFallbackBannerUrl();
    window.InstitutionBanner.resolvedBannerUrl = url;
    applyToProfileCovers(url);
    const banners = document.querySelectorAll('.welcome-banner');
    banners.forEach((el) => {
      el.style.backgroundImage = `url('${url.replace(/'/g, "\\'")}')`;
      el.classList.add('has-inst-banner');
    });
    applyLogoToWelcomeBanners(logoUrl || '');
    applyBannerToCourseCards(url);
    // Admin units may be rendered after this script runs; sync now + observe + gentle retries.
    syncAdminWelcomeUnits();
    observeAdminStats();
    setTimeout(syncAdminWelcomeUnits, 400);
    setTimeout(syncAdminWelcomeUnits, 1200);
    setTimeout(syncAdminWelcomeUnits, 2500);
    // Course cards may render after settings load.
    setTimeout(() => applyBannerToCourseCards(url), 800);
    setTimeout(() => applyBannerToCourseCards(url), 2000);
  }

  function applyToProfileCovers(bannerUrl) {
    const banner = resolveAssetUrl(bannerUrl) || getFallbackBannerUrl();
    const fallback = getFallbackBannerUrl();
    const quoteUrl = (url) => `url(${JSON.stringify(url)})`;
    const layers = [
      'linear-gradient(135deg, rgba(15,23,42,.25), rgba(15,23,42,.1))',
      quoteUrl(banner),
      quoteUrl(fallback),
      'linear-gradient(135deg, #006a3f, #004d2e)',
    ];

    document.querySelectorAll('.profile-cover .cover-gradient').forEach((cover) => {
      cover.style.backgroundImage = layers.join(', ');
      cover.style.backgroundSize = 'cover';
      cover.style.backgroundPosition = 'center';
      cover.style.backgroundRepeat = 'no-repeat';
    });
  }

  function applyToProfileAvatars(logoUrl) {
    const fallback = toFrontendAsset('/assets/img/logo.png');
    const logo = resolveAssetUrl(logoUrl) || fallback;
    document.querySelectorAll('#profileImage').forEach((img) => {
      if (img.dataset.userPhoto === '1') return;
      img.onerror = function () {
        this.onerror = null;
        this.src = fallback;
      };
      img.src = logo;
    });
  }

  function applyToHeaderAvatars(logoUrl) {
    const fallback = toFrontendAsset('/assets/img/logo.png');
    const logo = resolveAssetUrl(logoUrl) || fallback;
    document.querySelectorAll('#userAvatarImg').forEach((img) => {
      if (img.dataset.userPhoto === '1') return;
      const initials = document.getElementById('userInitials');
      const avatar = document.getElementById('userAvatar');
      img.onerror = function () {
        this.onerror = null;
        this.src = fallback;
      };
      img.onload = function () {
        this.style.display = 'block';
        this.style.objectFit = 'contain';
        if (initials) initials.style.display = 'none';
        if (avatar) avatar.style.background = 'transparent';
      };
      img.style.display = 'block';
      img.style.objectFit = 'contain';
      img.src = logo;
      if (initials) initials.style.display = 'none';
      if (avatar) avatar.style.background = 'transparent';
    });
  }

  async function renderAll() {
    ensureStyles();
    const settings = await getSettings(false);
    const chosen = resolveAssetUrl(settings.banner_url || '') || getFallbackBannerUrl();
    applyToWelcomeBanners(chosen, settings.logo_url || '');
    applyToProfileAvatars(settings.logo_url || '');
    applyToHeaderAvatars(settings.logo_url || '');
  }

  document.addEventListener('page:loaded', async (event) => {
    if (event.detail?.page !== 'myprofile') return;
    const settings = await getSettings(false);
    applyToProfileCovers(settings.banner_url || '');
    applyToProfileAvatars(settings.logo_url || '');
    applyToHeaderAvatars(settings.logo_url || '');
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', renderAll);
  } else {
    renderAll();
  }

  function normalizeDateFormat(value) {
    const v = String(value || '').trim();
    const map = { 'Y-m-d': 'YYYY-MM-DD', 'd/m/Y': 'DD/MM/YYYY', 'm/d/Y': 'MM/DD/YYYY', 'd-m-Y': 'DD-MM-YYYY' };
    const normalized = map[v] || v;
    return ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'DD-MM-YYYY'].includes(normalized) ? normalized : 'DD/MM/YYYY';
  }

  function normalizeTimeFormat(value) {
    const v = String(value || '').trim();
    if (v === '12' || v === '24') return v;
    if (/H/.test(v)) return '24';
    if (/h|g/i.test(v)) return '12';
    return '24';
  }

  function getDisplayFormats() {
    let storedDate = '';
    let storedTime = '';
    try {
      storedDate = localStorage.getItem('lms_display_date_format') || '';
      storedTime = localStorage.getItem('lms_display_time_format') || '';
    } catch (_) {}
    return {
      date_format: normalizeDateFormat((settingsCache && settingsCache.date_format) || storedDate || 'DD/MM/YYYY'),
      time_format: normalizeTimeFormat((settingsCache && settingsCache.time_format) || storedTime || '24'),
    };
  }

  function formatDateBySetting(dateLike) {
    const d = dateLike instanceof Date ? dateLike : new Date(dateLike);
    if (Number.isNaN(d.getTime())) return '';
    const fmt = getDisplayFormats().date_format;
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    switch (fmt) {
      case 'MM/DD/YYYY': return `${month}/${day}/${year}`;
      case 'YYYY-MM-DD': return `${year}-${month}-${day}`;
      case 'DD-MM-YYYY': return `${day}-${month}-${year}`;
      case 'DD/MM/YYYY':
      default: return `${day}/${month}/${year}`;
    }
  }

  function formatTimeBySetting(dateLike, includeSeconds) {
    const d = dateLike instanceof Date ? dateLike : new Date(dateLike);
    if (Number.isNaN(d.getTime())) return '';
    const mode = getDisplayFormats().time_format;
    const minutes = String(d.getMinutes()).padStart(2, '0');
    const seconds = String(d.getSeconds()).padStart(2, '0');
    if (mode === '12') {
      const h24 = d.getHours();
      const suffix = h24 >= 12 ? 'PM' : 'AM';
      const h12 = h24 % 12 || 12;
      return includeSeconds ? `${h12}:${minutes}:${seconds} ${suffix}` : `${h12}:${minutes} ${suffix}`;
    }
    const hours = String(d.getHours()).padStart(2, '0');
    return includeSeconds ? `${hours}:${minutes}:${seconds}` : `${hours}:${minutes}`;
  }

  function formatDateTimeBySetting(dateLike) {
    const d = dateLike instanceof Date ? dateLike : new Date(dateLike);
    if (Number.isNaN(d.getTime())) return '';
    return `${formatDateBySetting(d)} ${formatTimeBySetting(d)}`;
  }

  window.InstitutionBanner = {
    renderAll,
    getSettings,
    resolveAssetUrl,
    applyToWelcomeBanners,
    getFallbackBannerUrl,
    getDisplayFormats,
    formatDate: formatDateBySetting,
    formatTime: formatTimeBySetting,
    formatDateTime: formatDateTimeBySetting,
    resolvedBannerUrl: ''
  };
})();
