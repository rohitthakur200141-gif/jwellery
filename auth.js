'use strict';

(() => {
  const AUTH_API = '/api/auth';

  async function apiJson(path, options = {}) {
    const res = await fetch(`${AUTH_API}${path}`, {
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      },
      ...options
    });
    let data = {};
    try {
      data = await res.json();
    } catch {
      data = {};
    }
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  function renderNavAuth(user) {
    const slot = document.getElementById('auth-nav-slot');
    if (slot) {
      if (user) {
        const firstName = (user.name || user.email || 'Member').split(/\s+/)[0];
        slot.innerHTML = '';
        const chip = document.createElement('span');
        chip.className = 'auth-user-chip';
        chip.title = user.email || user.name || '';
        chip.textContent = firstName;

        const link = document.createElement('a');
        link.className = 'auth-nav-link';
        link.href = 'logout.html';
        link.textContent = 'Logout';

        slot.append(chip, link);
      } else {
        slot.innerHTML = '<a class="auth-nav-link" href="login.html">Login</a>';
      }
    }

    const mobileLink = document.getElementById('mobile-auth-link');
    if (mobileLink) {
      if (user) {
        mobileLink.href = 'logout.html';
        mobileLink.innerHTML = `Logout (${escapeHtml((user.name || 'Account').split(/\s+/)[0])}) <span>09</span>`;
      } else {
        mobileLink.href = 'login.html';
        mobileLink.innerHTML = 'Member Login <span>09</span>';
      }
    }
  }

  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = String(text ?? '');
    return div.innerHTML;
  }

  async function fetchCurrentUser() {
    try {
      const data = await apiJson('/me', { method: 'GET' });
      return data?.authenticated ? data.user : null;
    } catch {
      return null;
    }
  }

  function showStatus(el, message, type) {
    if (!el) return;
    el.textContent = message;
    el.className = `auth-status ${type}`;
    el.hidden = false;
  }

  function clearStatus(el) {
    if (!el) return;
    el.textContent = '';
    el.hidden = true;
  }

  function initLoginPage(currentUser) {
    const loginView = document.getElementById('login-view');
    const signedInView = document.getElementById('already-signed-in-view');
    const statusEl = document.getElementById('auth-status');
    const loginForm = document.getElementById('login-form');
    const registerForm = document.getElementById('register-form');
    const tabButtons = document.querySelectorAll('[data-auth-tab]');
    const headingEl = document.getElementById('auth-form-title');
    const subtitleEl = document.getElementById('auth-form-subtitle');

    if (!loginForm || !registerForm) return;

    if (currentUser && signedInView && loginView) {
      const nameEl = document.getElementById('signed-in-name');
      const emailEl = document.getElementById('signed-in-email');
      if (nameEl) nameEl.textContent = currentUser.name || 'Alankar Member';
      if (emailEl) emailEl.textContent = currentUser.email || '';
      loginView.hidden = true;
      signedInView.hidden = false;
    }

    function setTab(mode) {
      const isRegister = mode === 'register';
      loginForm.hidden = isRegister;
      registerForm.hidden = !isRegister;
      tabButtons.forEach(btn => {
        const active = btn.dataset.authTab === mode;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', String(active));
      });
      if (headingEl) {
        headingEl.innerHTML = isRegister
          ? 'Create your <em>account.</em>'
          : 'Welcome <em>back.</em>';
      }
      if (subtitleEl) {
        subtitleEl.textContent = isRegister
          ? 'Join the Alankar Maison to manage your profile and saved pieces.'
          : 'Sign in with your email and password to continue.';
      }
      clearStatus(statusEl);
    }

    tabButtons.forEach(btn => {
      btn.addEventListener('click', () => setTab(btn.dataset.authTab));
    });

    if (new URLSearchParams(location.search).get('mode') === 'register') {
      setTab('register');
    }

    document.querySelectorAll('[data-toggle-pw]').forEach(btn => {
      btn.addEventListener('click', () => {
        const input = document.getElementById(btn.dataset.togglePw);
        if (!input) return;
        const hidden = input.type === 'password';
        input.type = hidden ? 'text' : 'password';
        btn.textContent = hidden ? 'Hide' : 'Show';
      });
    });

    const params = new URLSearchParams(location.search);
    const rawNext = params.get('next') || 'index.html';
    const nextUrl = rawNext.startsWith('/') || /^[a-zA-Z0-9._-]+(\.html)?(#.*)?$/.test(rawNext)
      ? rawNext
      : 'index.html';

    loginForm.addEventListener('submit', async e => {
      e.preventDefault();
      clearStatus(statusEl);
      const submitBtn = loginForm.querySelector('button[type="submit"]');
      const email = document.getElementById('login-email').value.trim();
      const password = document.getElementById('login-password').value;

      submitBtn.disabled = true;
      submitBtn.textContent = 'Signing in…';
      try {
        const data = await apiJson('/login', {
          method: 'POST',
          body: JSON.stringify({ email, password })
        });
        renderNavAuth(data.user);
        showStatus(statusEl, `Welcome back, ${data.user.name}. Redirecting…`, 'success');
        setTimeout(() => {
          window.location.href = nextUrl;
        }, 650);
      } catch (err) {
        showStatus(statusEl, err.message, 'error');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Sign in';
      }
    });

    registerForm.addEventListener('submit', async e => {
      e.preventDefault();
      clearStatus(statusEl);
      const submitBtn = registerForm.querySelector('button[type="submit"]');
      const name = document.getElementById('register-name').value.trim();
      const email = document.getElementById('register-email').value.trim();
      const password = document.getElementById('register-password').value;
      const confirm = document.getElementById('register-confirm').value;

      if (password !== confirm) {
        showStatus(statusEl, 'Passwords do not match.', 'error');
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = 'Creating account…';
      try {
        const data = await apiJson('/register', {
          method: 'POST',
          body: JSON.stringify({ name, email, password })
        });
        renderNavAuth(data.user);
        showStatus(statusEl, `Welcome to Alankar, ${data.user.name}. Redirecting…`, 'success');
        setTimeout(() => {
          window.location.href = nextUrl;
        }, 650);
      } catch (err) {
        showStatus(statusEl, err.message, 'error');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Create account';
      }
    });
  }

  function initLogoutPage(currentUser) {
    const activeView = document.getElementById('logout-active-view');
    const signedOutView = document.getElementById('logout-complete-view');
    const statusEl = document.getElementById('logout-status');
    const logoutBtn = document.getElementById('confirm-logout-btn');

    if (!activeView || !signedOutView) return;

    function showSignedOut(titleText, bodyText) {
      activeView.hidden = true;
      signedOutView.hidden = false;
      const title = document.getElementById('logout-complete-title');
      const copy = document.getElementById('logout-complete-copy');
      if (title && titleText) title.innerHTML = titleText;
      if (copy && bodyText) copy.textContent = bodyText;
    }

    if (!currentUser) {
      showSignedOut(
        'No active <em>session.</em>',
        'You are currently signed out of Alankar Jewellery.'
      );
      return;
    }

    const nameEl = document.getElementById('logout-user-name');
    const emailEl = document.getElementById('logout-user-email');
    if (nameEl) nameEl.textContent = currentUser.name || 'Alankar Member';
    if (emailEl) emailEl.textContent = currentUser.email || '';
    activeView.hidden = false;
    signedOutView.hidden = true;

    async function performLogout() {
      clearStatus(statusEl);
      if (logoutBtn) {
        logoutBtn.disabled = true;
        logoutBtn.textContent = 'Signing out…';
      }
      try {
        await apiJson('/logout', { method: 'POST' });
        renderNavAuth(null);
        showSignedOut(
          'You have been <em>signed out.</em>',
          'Your Alankar Jewellery session has ended securely.'
        );
      } catch (err) {
        showStatus(statusEl, err.message, 'error');
        if (logoutBtn) {
          logoutBtn.disabled = false;
          logoutBtn.textContent = 'Sign out';
        }
      }
    }

    logoutBtn?.addEventListener('click', performLogout);
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const user = await fetchCurrentUser();
    renderNavAuth(user);

    const page = document.body.dataset.authPage;
    if (page === 'login') initLoginPage(user);
    if (page === 'logout') initLogoutPage(user);
  });
})();
