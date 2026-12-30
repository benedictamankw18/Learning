/* ============================================
   Login Page Logic
   Handle login form and quick login buttons
============================================ */

let pendingMfaChallenge = null;
let pendingMfaRemember = false;

// Prevent authenticated users from accessing login page
document.addEventListener('DOMContentLoaded', () => {
    Auth.preventAuthAccess();
    initLoginPage();
});

/**
 * Initialize login page
 */
function initLoginPage() {
    const loginForm = document.getElementById('loginForm');
    const loginInput = document.getElementById('login');
    const passwordInput = document.getElementById('password');
    const togglePasswordBtn = document.getElementById('togglePassword');
    const rememberCheckbox = document.getElementById('rememberMe');
    const loginBtn = document.getElementById('loginBtn');

    //Auth.clearToken();
    //check if session exists and redirect to dashboard
    // if (Auth.isAuthenticated()) {
    //     const user = Auth.getUser();
    //     Auth.redirectToDashboard(user.role);
    //     return;
    // }

    // Setup event listeners
    if (loginForm) {
        loginForm.addEventListener('submit', handleLogin);
    }

    if (togglePasswordBtn) {
        togglePasswordBtn.addEventListener('click', togglePasswordVisibility);
    }

    const mfaBackBtn = document.getElementById('mfaBackBtn');
    if (mfaBackBtn) mfaBackBtn.addEventListener('click', resetMfaChallenge);

    // Setup quick login buttons
    setupQuickLoginButtons();

    // Focus on login input
    if (loginInput) {
        loginInput.focus();
    }

    // Show session-expired message if redirected due to inactivity
    try {
        if (sessionStorage.getItem('lms_session_expired') === '1') {
            sessionStorage.removeItem('lms_session_expired');
            showAlert('Your session has expired due to inactivity. Please log in again.', ALERT_TYPES.WARNING);
        }
    } catch (e) { /* storage blocked */ }

    // Auto-fill remembered login (optional)
    const rememberedLogin = localStorage.getItem('lms_remembered_login');
    if (rememberedLogin && loginInput) {
        loginInput.value = rememberedLogin;
        if (rememberCheckbox) {
            rememberCheckbox.checked = true;
        }
    }
}

/**
 * Handle login form submission
 */
async function handleLogin(event) {
    event.preventDefault();

    const loginInput = document.getElementById('login');
    const passwordInput = document.getElementById('password');
    const rememberCheckbox = document.getElementById('rememberMe');

    // Get form values
    const login = loginInput.value.trim();
    const password = passwordInput.value;
    const remember = pendingMfaChallenge
        ? pendingMfaRemember
        : (rememberCheckbox ? rememberCheckbox.checked : false);

    // Validate inputs
    if (!pendingMfaChallenge && (!login || !password)) {
        showAlert('Please enter both login and password', ALERT_TYPES.ERROR);
        return;
    }

    // Show loading state
    setLoginButtonLoading(true);

    try {
        let result;
        if (pendingMfaChallenge) {
            const codeInput = document.getElementById('mfaCode');
            const code = codeInput ? codeInput.value.trim() : '';
            if (!code) {
                setLoginButtonLoading(false);
                showAlert('Enter an authenticator or recovery code', ALERT_TYPES.ERROR);
                return;
            }
            result = await Auth.completeMfaLogin(pendingMfaChallenge, code, remember);
            pendingMfaChallenge = null;
        } else {
            result = await Auth.login({ login, password }, remember);
            if (result.requiresMfa) {
                enterMfaChallenge(result, remember);
                return;
            }
        }

        finishLogin(result, login, remember);

    } catch (error) {
        console.warn('Login issue:', error);
        showAlert(error.message || 'Login failed. Please try again.', ALERT_TYPES.ERROR);
        setLoginButtonLoading(false);
    }
}

function enterMfaChallenge(result, remember) {
    pendingMfaChallenge = result.challengeToken;
    pendingMfaRemember = remember;
    document.getElementById('credentialsFields').hidden = true;
    document.querySelector('.form-options').hidden = true;
    document.getElementById('mfaChallengeFields').hidden = false;
    document.getElementById('login').disabled = true;
    document.getElementById('password').disabled = true;
    const codeInput = document.getElementById('mfaCode');
    codeInput.disabled = false;
    codeInput.required = true;
    codeInput.focus();
    document.querySelector('#loginBtn .btn-txt').textContent = 'Verify & Sign In';
    setLoginButtonLoading(false);
    showAlert('Enter a code from your authenticator app or use a recovery code.', ALERT_TYPES.INFO);
}

function resetMfaChallenge() {
    pendingMfaChallenge = null;
    pendingMfaRemember = false;
    document.getElementById('credentialsFields').hidden = false;
    document.querySelector('.form-options').hidden = false;
    document.getElementById('mfaChallengeFields').hidden = true;
    document.getElementById('login').disabled = false;
    document.getElementById('password').disabled = false;
    const codeInput = document.getElementById('mfaCode');
    codeInput.value = '';
    codeInput.required = false;
    codeInput.disabled = true;
    document.querySelector('#loginBtn .btn-txt').textContent = 'Sign In';
}

function finishLogin(result, login, remember) {
    if (remember) {
        localStorage.setItem('lms_remembered_login', login);
    } else {
        localStorage.removeItem('lms_remembered_login');
    }

    showAlert(result.message || 'Login successful!', ALERT_TYPES.SUCCESS);
    setTimeout(() => {
        Auth.redirectToDashboard(result.user.role);
    }, 800);
}

/**
 * Setup quick login buttons for demo
 */
function setupQuickLoginButtons() {
    const quickLogin = document.querySelector('.quick-login');
    const hasDemoCredentials = DEMO_CREDENTIALS && Object.keys(DEMO_CREDENTIALS).length > 0;

    // Quick login is a development-only convenience. Hide it everywhere else.
    if (APP_ENV !== 'development' || !hasDemoCredentials) {
        if (quickLogin) quickLogin.style.display = 'none';
        return;
    }

    const quickButtons = document.querySelectorAll('.quick-btn');

    quickButtons.forEach(button => {
        button.addEventListener('click', async (e) => {
            const role = e.currentTarget.dataset.role;
            
            if (role && DEMO_CREDENTIALS[role]) {
                await handleQuickLogin(role);
            }
        });
    });
}

/**
 * Handle quick login (demo)
 */
async function handleQuickLogin(role) {
    const credentials = DEMO_CREDENTIALS[role];
    
    if (!credentials) {
        showAlert('Demo credentials not found', ALERT_TYPES.ERROR);
        return;
    }

    // Fill form fields
    const loginInput = document.getElementById('login');
    const passwordInput = document.getElementById('password');

    if (loginInput) loginInput.value = credentials.login;
    if (passwordInput) passwordInput.value = credentials.password;

    // Show loading state
    setLoginButtonLoading(true);

    try {
        // Attempt login
        const result = await Auth.login(credentials, false);
        if (result.requiresMfa) {
            enterMfaChallenge(result, false);
            return;
        }

        // Show success message
        showAlert(`Logged in as ${role}!`, ALERT_TYPES.SUCCESS);

        // Redirect to dashboard
        setTimeout(() => {
            Auth.redirectToDashboard(result.user.role);
        }, 800);

    } catch (error) {
        console.warn('Quick login issue:', error);
        showAlert(error.message || 'Quick login failed. Please try again.', ALERT_TYPES.ERROR);
        setLoginButtonLoading(false);
    }
}

/**
 * Toggle password visibility
 */
function togglePasswordVisibility() {
    const passwordInput = document.getElementById('password');
    const toggleIcon = document.querySelector('#togglePassword i');

    if (!passwordInput || !toggleIcon) return;

    if (passwordInput.type === 'password') {
        passwordInput.type = 'text';
        toggleIcon.classList.remove('fa-eye');
        toggleIcon.classList.add('fa-eye-slash');
    } else {
        passwordInput.type = 'password';
        toggleIcon.classList.remove('fa-eye-slash');
        toggleIcon.classList.add('fa-eye');
    }
}

/**
 * Set login button loading state
 */
function setLoginButtonLoading(isLoading) {
    const loginBtn = document.getElementById('loginBtn');
    const btnText = loginBtn?.querySelector('.btn-txt');
    const btnLoader = loginBtn?.querySelector('.btn-loader');

    if (!loginBtn) return;

    if (isLoading) {
        loginBtn.disabled = true;
        if (btnText) btnText.style.visibility = 'hidden';
        if (btnLoader) btnLoader.style.display = 'block';
    } else {
        loginBtn.disabled = false;
        if (btnText) btnText.style.visibility = 'visible';
        if (btnLoader) btnLoader.style.display = 'none';
    }
}

/**
 * Show alert message
 */
function showAlert(message, type = ALERT_TYPES.INFO) {
    // Remove existing alerts
    const existingAlerts = document.querySelectorAll('.alert');
    existingAlerts.forEach(alert => alert.remove());

    // Create alert element
    const alert = document.createElement('div');
    alert.className = `alert alert-${type} slide-down`;
    
    // Icon based on type
    let icon = 'fa-info-circle';
    if (type === ALERT_TYPES.SUCCESS) icon = 'fa-check-circle';
    if (type === ALERT_TYPES.ERROR) icon = 'fa-exclamation-circle';
    if (type === ALERT_TYPES.WARNING) icon = 'fa-exclamation-triangle';

    alert.innerHTML = `
        <i class="fas ${icon}"></i>
        <span>${message}</span>
        <button class="alert-close" onclick="this.parentElement.remove()">
            <i class="fas fa-times"></i>
        </button>
    `;

    // Find alert container or create one
    let alertContainer = document.getElementById('alertContainer');
    
    if (!alertContainer) {
        alertContainer = document.createElement('div');
        alertContainer.id = 'alertContainer';
        alertContainer.style.cssText = `
            position: fixed;
            top: 2rem;
            right: 2rem;
            z-index: 9999;
            max-width: 400px;
        `;
        document.body.appendChild(alertContainer);
    }

    // Add alert to container
    alertContainer.appendChild(alert);

    // Auto-remove after 5 seconds
    setTimeout(() => {
        if (alert.parentElement) {
            alert.classList.add('fade-out');
            setTimeout(() => alert.remove(), 300);
        }
    }, 5000);
}

/**
 * Handle forgot password
 */
// function handleForgotPassword(event) {
//     event.preventDefault();
    
//     // For demo purposes, just show an alert
//     showAlert('Password reset feature coming soon!', ALERT_TYPES.INFO);
    
//     // In production, you would redirect to a password reset page:
//     // window.location.href = '/forgot-password.html';
// }

// // Add forgot password link handler
// document.addEventListener('DOMContentLoaded', () => {
//     const forgotPasswordLink = document.querySelector('.forgot-password');
//     if (forgotPasswordLink) {
//         forgotPasswordLink.addEventListener('click', handleForgotPassword);
//     }
// });

/**
 * Handle Enter key press
 */
document.addEventListener('keypress', (event) => {
    if (event.key === 'Enter') {
        const loginForm = document.getElementById('loginForm');
        if (loginForm && document.activeElement.form === loginForm) {
            event.preventDefault();
            loginForm.dispatchEvent(new Event('submit'));
        }
    }
});
