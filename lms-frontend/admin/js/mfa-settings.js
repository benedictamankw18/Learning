(function () {
  'use strict';

  const byId = id => document.getElementById(id);
  const actionPanelIds = [
    'mfaSetupPasswordPanel',
    'mfaEnrollmentPanel',
    'mfaRecoveryCodePanel',
    'mfaDisablePanel',
  ];
  let mfaEnabled = false;
  let statusAvailable = false;
  let currentRecoveryCodes = [];

  function notify(message, type) {
    if (typeof window.showToast === 'function') {
      window.showToast(message, type || 'success');
    } else {
      window.alert(message);
    }
  }

  function setLoading(button, loading) {
    if (!button) return;
    if (loading) {
      button.dataset.originalHtml = button.innerHTML;
      button.disabled = true;
      button.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Please wait...';
    } else {
      button.disabled = false;
      if (button.dataset.originalHtml) {
        button.innerHTML = button.dataset.originalHtml;
        delete button.dataset.originalHtml;
      }
    }
  }

  function hideActionPanels() {
    actionPanelIds.forEach(id => { byId(id).hidden = true; });
  }

  function clearRecoveryCodes() {
    currentRecoveryCodes = [];
    byId('mfaRecoveryCodesView').hidden = true;
    byId('mfaRecoveryCodeList').replaceChildren();
  }

  async function copyText(text, description) {
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
      notify(`Clipboard access is unavailable. Select and copy the ${description} manually.`, 'error');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      notify(`${description} copied. Store it somewhere secure.`);
    } catch (error) {
      console.error(`Could not copy ${description}:`, error);
      notify(`Could not copy the ${description}. Select and copy it manually.`, 'error');
    }
  }

  function clearSetupSecret() {
    byId('mfaSecret').textContent = '';
    byId('mfaQrCode').removeAttribute('src');
    byId('mfaQrCode').hidden = true;
    byId('mfaQrError').hidden = true;
  }

  function restoreStatusView() {
    hideActionPanels();
    clearRecoveryCodes();
    byId('mfaStatusBanner').hidden = false;
    byId('mfaRecoverySection').hidden = !statusAvailable || !mfaEnabled;
    byId('mfaRecoveryHeader').hidden = false;
  }

  function showWorkflow(panelId) {
    hideActionPanels();
    clearRecoveryCodes();
    byId('mfaStatusBanner').hidden = true;
    byId('mfaRecoverySection').hidden = true;
    byId('mfaRecoveryHeader').hidden = false;

    if (panelId === 'mfaRecoveryCodePanel') {
      byId('mfaRecoverySection').hidden = false;
      byId('mfaRecoveryHeader').hidden = true;
    }
    byId(panelId).hidden = false;
  }

  function buildOtpAuthUri(secret) {
    const user = window.Auth && typeof window.Auth.getUser === 'function'
      ? window.Auth.getUser() || {}
      : {};
    const issuer = 'Learning Management System';
    const account = String(user.email || user.username || `user-${user.user_id || ''}`);
    const parameters = new URLSearchParams({
      secret,
      issuer,
      algorithm: 'SHA1',
      digits: '6',
      period: '30',
    });
    return `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}?${parameters.toString()}`;
  }

  function renderSetupQr(secret) {
    const image = byId('mfaQrCode');
    const fallback = byId('mfaQrError');
    image.hidden = true;
    fallback.hidden = true;

    if (typeof window.qrcode !== 'function') {
      console.error('Local QR-code generator is unavailable; use the manual authenticator key.');
      fallback.hidden = false;
      return;
    }

    try {
      const qrCode = window.qrcode(0, 'M');
      qrCode.addData(buildOtpAuthUri(secret));
      qrCode.make();
      image.src = qrCode.createDataURL(4, 4);
      image.hidden = false;
    } catch (error) {
      console.error('Could not render the authenticator setup QR code:', error);
      fallback.hidden = false;
    }
  }

  function showRecoveryCodes(codes) {
    const list = byId('mfaRecoveryCodeList');
    currentRecoveryCodes = codes.slice();
    list.replaceChildren();
    codes.forEach(code => {
      const item = document.createElement('span');
      item.className = 'backup-code-item';
      item.textContent = code;
      list.appendChild(item);
    });

    hideActionPanels();
    byId('mfaStatusBanner').hidden = true;
    byId('mfaRecoverySection').hidden = false;
    byId('mfaRecoveryHeader').hidden = true;
    byId('mfaRecoveryCodesView').hidden = false;
  }

  async function loadStatus(restoreView) {
    const title = byId('mfaStatusTitle');
    if (!title) return;
    try {
      const response = await AuthAPI.getMfaStatus();
      const status = response && response.success ? response.data : null;
      if (!status) throw new Error(response?.message || 'Could not load security status');

      statusAvailable = true;
      mfaEnabled = !!status.enabled;
      if (mfaEnabled) {
        title.textContent = '2FA is Active';
        byId('mfaProfileStatus').textContent = '2FA Enabled';
        byId('mfaStatusMessage').textContent = 'Your account requires an authenticator code at every login.';
        byId('mfaEnabledDate').textContent = status.enabled_at
          ? `Enabled on: ${new Date(status.enabled_at.replace(' ', 'T')).toLocaleDateString()}`
          : 'Enabled date unavailable';
        byId('mfaEnabledDate').hidden = false;
        byId('mfaEnableBtn').hidden = true;
        byId('mfaDisableBtn').hidden = false;
        byId('mfaRecoveryStatus').textContent = status.recovery_codes_remaining > 0
          ? `${status.recovery_codes_remaining} unused recovery code(s) available. Codes are shown only when generated.`
          : 'No unused recovery codes remain. Regenerate them now.';
      } else {
        title.textContent = '2FA is Not Enabled';
        byId('mfaProfileStatus').textContent = '2FA Not Enabled';
        byId('mfaStatusMessage').textContent = 'Add an authenticator code as an extra verification step at login.';
        byId('mfaEnabledDate').hidden = true;
        byId('mfaEnableBtn').hidden = false;
        byId('mfaDisableBtn').hidden = true;
      }
    } catch (error) {
      console.error('Failed to load two-factor authentication status:', error);
      statusAvailable = false;
      mfaEnabled = false;
      title.textContent = 'Security status unavailable';
      byId('mfaProfileStatus').textContent = '2FA status unavailable';
      byId('mfaStatusMessage').textContent = 'Could not load 2FA status. Refresh the page and try again.';
      byId('mfaEnabledDate').hidden = true;
      byId('mfaEnableBtn').hidden = true;
      byId('mfaDisableBtn').hidden = true;
    }

    if (restoreView !== false) restoreStatusView();
  }

  function bind() {
    const statusTitle = byId('mfaStatusTitle');
    const section = statusTitle?.closest('.panel-section');
    if (!section || section.dataset.mfaBound === '1') return;
    section.dataset.mfaBound = '1';

    byId('mfaEnableBtn').addEventListener('click', () => {
      showWorkflow('mfaSetupPasswordPanel');
      byId('mfaSetupPassword').focus();
    });

    byId('mfaBeginSetupBtn').addEventListener('click', async event => {
      const button = event.currentTarget;
      const password = byId('mfaSetupPassword').value;
      if (!password) {
        notify('Enter your current password to continue.', 'error');
        return;
      }
      setLoading(button, true);
      try {
        const response = await AuthAPI.beginMfaSetup(password);
        if (!response.success || !response.data?.secret) {
          throw new Error(response.message || 'Unable to start authenticator setup');
        }
        byId('mfaSecret').textContent = response.data.secret;
        showWorkflow('mfaEnrollmentPanel');
        renderSetupQr(response.data.secret);
        byId('mfaSetupCode').focus();
      } catch (error) {
        notify(error.message || 'Unable to start authenticator setup.', 'error');
      } finally {
        setLoading(button, false);
      }
    });

    byId('mfaCopySecretBtn').addEventListener('click', () => {
      copyText(byId('mfaSecret').textContent, 'authenticator setup key');
    });

    byId('mfaConfirmSetupBtn').addEventListener('click', async event => {
      const button = event.currentTarget;
      const code = byId('mfaSetupCode').value.trim();
      if (!code) {
        notify('Enter the code from your authenticator app.', 'error');
        return;
      }
      setLoading(button, true);
      try {
        const response = await AuthAPI.confirmMfaSetup(code);
        if (!response.success || !Array.isArray(response.data?.recovery_codes)) {
          throw new Error(response.message || 'Unable to confirm authenticator setup');
        }
        byId('mfaSetupCode').value = '';
        clearSetupSecret();
        await loadStatus(false);
        showRecoveryCodes(response.data.recovery_codes);
        notify('Two-factor authentication is enabled. Save your recovery codes now.');
      } catch (error) {
        notify(error.message || 'Unable to verify authenticator code.', 'error');
      } finally {
        setLoading(button, false);
      }
    });

    byId('mfaRegenerateBtn').addEventListener('click', () => {
      showWorkflow('mfaRecoveryCodePanel');
      byId('mfaRecoveryVerifyCode').focus();
    });

    byId('mfaRegenerateSubmitBtn').addEventListener('click', async event => {
      const button = event.currentTarget;
      const code = byId('mfaRecoveryVerifyCode').value.trim();
      if (!code) {
        notify('Enter an authenticator or unused recovery code.', 'error');
        return;
      }
      setLoading(button, true);
      try {
        const response = await AuthAPI.regenerateMfaRecoveryCodes(code);
        if (!response.success || !Array.isArray(response.data?.recovery_codes)) {
          throw new Error(response.message || 'Unable to regenerate recovery codes');
        }
        byId('mfaRecoveryVerifyCode').value = '';
        await loadStatus(false);
        showRecoveryCodes(response.data.recovery_codes);
        notify('Recovery codes regenerated. Save the new codes now.');
      } catch (error) {
        notify(error.message || 'Unable to regenerate recovery codes.', 'error');
      } finally {
        setLoading(button, false);
      }
    });

    byId('mfaDisableBtn').addEventListener('click', () => {
      showWorkflow('mfaDisablePanel');
      byId('mfaDisablePassword').focus();
    });

    byId('mfaDisableSubmitBtn').addEventListener('click', async event => {
      const button = event.currentTarget;
      const password = byId('mfaDisablePassword').value;
      const code = byId('mfaDisableCode').value.trim();
      if (!password || !code) {
        notify('Enter your current password and an authenticator or recovery code.', 'error');
        return;
      }
      setLoading(button, true);
      try {
        const response = await AuthAPI.disableMfa(password, code);
        if (!response.success) throw new Error(response.message || 'Unable to disable 2FA');
        byId('mfaDisablePassword').value = '';
        byId('mfaDisableCode').value = '';
        await loadStatus();
        notify('Two-factor authentication disabled.');
      } catch (error) {
        notify(error.message || 'Unable to disable 2FA.', 'error');
      } finally {
        setLoading(button, false);
      }
    });

    byId('mfaHideRecoveryCodesBtn').addEventListener('click', () => loadStatus());
    byId('mfaCopyRecoveryCodesBtn').addEventListener('click', () => {
      copyText(currentRecoveryCodes.join('\n'), 'recovery codes');
    });

    section.querySelectorAll('[data-mfa-cancel]').forEach(button => {
      button.addEventListener('click', () => {
        const panelsByAction = {
          'setup-password': ['mfaSetupPasswordPanel', ['mfaSetupPassword']],
          enrollment: ['mfaEnrollmentPanel', ['mfaSetupCode']],
          recovery: ['mfaRecoveryCodePanel', ['mfaRecoveryVerifyCode']],
          disable: ['mfaDisablePanel', ['mfaDisablePassword', 'mfaDisableCode']],
        };
        const action = panelsByAction[button.dataset.mfaCancel];
        if (!action) return;
        action[1].forEach(id => { byId(id).value = ''; });
        if (button.dataset.mfaCancel === 'enrollment') clearSetupSecret();
        loadStatus();
      });
    });

    loadStatus();
  }

  function init() {
    if (document.getElementById('mfaStatusTitle')) bind();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
  document.addEventListener('page:loaded', event => {
    if (event.detail?.page === 'myprofile') init();
  });
})();
