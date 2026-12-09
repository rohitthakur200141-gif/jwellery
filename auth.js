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

  const NAV_ICONS = {
    admin: '<svg class="auth-nav-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>',
    orders: '<svg class="auth-nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3z"/><path d="M9 8h6M9 12h6M9 16h4"/></svg>',
    profile: '<svg class="auth-nav-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0"/></svg>',
    logout: '<svg class="auth-nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/></svg>',
    login: '<svg class="auth-nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="M10 17l5-5-5-5"/><path d="M15 12H3"/></svg>'
  };

  function makeNavAction({ href, label, title, iconKey, extraClass = '' }) {
    const a = document.createElement('a');
    a.className = `auth-nav-link ${extraClass}`.trim();
    a.href = href;
    a.title = title || label;
    a.setAttribute('aria-label', title || label);
    a.innerHTML = `${NAV_ICONS[iconKey] || ''}<span class="auth-nav-label">${escapeHtml(label)}</span>`;
    return a;
  }

  function renderNavAuth(user, isAdmin = false) {
    const slot = document.getElementById('auth-nav-slot');
    if (slot) {
      slot.innerHTML = '';
      if (user) {
        const firstName = (user.name || user.email || 'Member').split(/\s+/)[0];
        if (isAdmin) {
          slot.appendChild(makeNavAction({
            href: '/admin',
            label: 'Admin',
            title: 'Admin Dashboard',
            iconKey: 'admin',
            extraClass: 'auth-admin-link auth-icon-collapse auth-mobile-hide'
          }));
        }

        slot.appendChild(makeNavAction({
          href: '/orders.html',
          label: 'Orders',
          title: 'My Orders',
          iconKey: 'orders',
          extraClass: 'auth-icon-collapse auth-mobile-hide'
        }));

        slot.appendChild(makeNavAction({
          href: '/profile.html',
          label: firstName,
          title: `Profile (${firstName})`,
          iconKey: 'profile',
          extraClass: 'auth-profile-link auth-icon-collapse'
        }));

        slot.appendChild(makeNavAction({
          href: 'logout.html',
          label: 'Logout',
          title: 'Logout',
          iconKey: 'logout',
          extraClass: 'auth-logout-link auth-icon-collapse auth-mobile-hide'
        }));
      } else {
        slot.appendChild(makeNavAction({
          href: 'login.html',
          label: 'Login',
          title: 'Member Login',
          iconKey: 'login'
        }));
      }
    }

    const mobileLink = document.getElementById('mobile-auth-link');
    if (mobileLink) {
      let mobileProfileLink = document.getElementById('mobile-profile-link');
      let mobileOrdersLink = document.getElementById('mobile-orders-link');
      let mobileAdminLink = document.getElementById('mobile-admin-link');

      if (user) {
        const firstName = escapeHtml((user.name || 'Account').split(/\s+/)[0]);
        if (!mobileProfileLink) {
          mobileProfileLink = document.createElement('a');
          mobileProfileLink.id = 'mobile-profile-link';
          mobileProfileLink.href = '/profile.html';
          mobileProfileLink.innerHTML = 'Profile <span>Account</span>';
          mobileLink.parentNode?.insertBefore(mobileProfileLink, mobileLink);
        }
        if (!mobileOrdersLink) {
          mobileOrdersLink = document.createElement('a');
          mobileOrdersLink.id = 'mobile-orders-link';
          mobileOrdersLink.href = '/orders.html';
          mobileOrdersLink.innerHTML = 'My Orders <span>Orders</span>';
          mobileLink.parentNode?.insertBefore(mobileOrdersLink, mobileLink);
        }
        if (isAdmin) {
          if (!mobileAdminLink) {
            mobileAdminLink = document.createElement('a');
            mobileAdminLink.id = 'mobile-admin-link';
            mobileAdminLink.href = '/admin';
            mobileAdminLink.innerHTML = 'Admin Dashboard <span>Admin</span>';
            mobileLink.parentNode?.insertBefore(mobileAdminLink, mobileLink);
          }
        } else {
          mobileAdminLink?.remove();
        }
        mobileLink.href = 'logout.html';
        mobileLink.innerHTML = `Logout (${firstName}) <span>Sign out</span>`;
      } else {
        mobileProfileLink?.remove();
        mobileOrdersLink?.remove();
        mobileAdminLink?.remove();
        mobileLink.href = 'login.html';
        mobileLink.innerHTML = 'Member Login <span>Account</span>';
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

  async function checkAdminAccess() {
    try {
      const res = await fetch('/api/admin/health', {
        method: 'GET',
        credentials: 'same-origin'
      });
      return res.status === 200;
    } catch {
      return false;
    }
  }

  async function syncNavAuth() {
    const user = await fetchCurrentUser();
    const isAdmin = user ? await checkAdminAccess() : false;
    renderNavAuth(user, isAdmin);
    try {
      document.dispatchEvent(new CustomEvent('alankar:auth', { detail: { user, isAdmin } }));
    } catch {}
    return { user, isAdmin };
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
    const cartPrompt = document.getElementById('logout-cart-prompt');
    const bagCountEl = document.getElementById('logout-bag-count');
    const moveWishlistBtn = document.getElementById('logout-move-wishlist-btn');
    const clearCartBtn = document.getElementById('logout-clear-cart-btn');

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

    let userState = { wishlist: [], unseenWishlist: [], bag: [] };

    async function loadUserCartForLogout() {
      try {
        const res = await fetch('/api/profile/storefront-state', {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store'
        });
        if (!res.ok) return;
        const data = await res.json();
        userState = {
          wishlist: Array.isArray(data.wishlist) ? data.wishlist : [],
          unseenWishlist: Array.isArray(data.unseenWishlist) ? data.unseenWishlist : [],
          bag: Array.isArray(data.bag) ? data.bag : []
        };
        const totalQty = userState.bag.reduce((sum, x) => sum + (Number(x.qty) || 1), 0);
        if (totalQty > 0 && cartPrompt && bagCountEl) {
          bagCountEl.textContent = String(totalQty);
          cartPrompt.hidden = false;
          if (logoutBtn) logoutBtn.hidden = true;
        }
      } catch {}
    }

    loadUserCartForLogout();

    async function clearCartStorage(moveToWishlist) {
      try {
        localStorage.removeItem(`AURIELLE-bag:${currentUser.id}`);
        localStorage.removeItem('AURIELLE-bag');
      } catch {}

      const payload = { bag: [] };
      if (moveToWishlist && userState.bag.length) {
        const wSet = new Set(userState.wishlist);
        const uSet = new Set(userState.unseenWishlist);
        for (const item of userState.bag) {
          if (item && item.id && !wSet.has(item.id)) {
            wSet.add(item.id);
            uSet.add(item.id);
          }
        }
        payload.wishlist = [...wSet];
        payload.unseenWishlist = [...uSet];
        try {
          localStorage.setItem(`AURIELLE-favourites:${currentUser.id}`, JSON.stringify(payload.wishlist));
          localStorage.setItem(`AURIELLE-unseen-wishlist:${currentUser.id}`, JSON.stringify(payload.unseenWishlist));
        } catch {}
      }

      try {
        await fetch('/api/profile/storefront-state', {
          method: 'PUT',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      } catch {}
    }

    async function performLogout({ moveToWishlist = false } = {}) {
      clearStatus(statusEl);
      renderNavAuth(null, false);
      if (logoutBtn) {
        logoutBtn.disabled = true;
        logoutBtn.textContent = 'Signing out…';
      }
      if (moveWishlistBtn) moveWishlistBtn.disabled = true;
      if (clearCartBtn) clearCartBtn.disabled = true;
      try {
        await clearCartStorage(moveToWishlist);
        await apiJson('/logout', { method: 'POST' });
        renderNavAuth(null, false);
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
        if (moveWishlistBtn) moveWishlistBtn.disabled = false;
        if (clearCartBtn) clearCartBtn.disabled = false;
      }
    }

    logoutBtn?.addEventListener('click', () => performLogout({ moveToWishlist: false }));
    clearCartBtn?.addEventListener('click', () => performLogout({ moveToWishlist: false }));
    moveWishlistBtn?.addEventListener('click', () => performLogout({ moveToWishlist: true }));
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const { user } = await syncNavAuth();

    const page = document.body.dataset.authPage;
    if (page === 'login') initLoginPage(user);
    if (page === 'logout') initLogoutPage(user);
  });

  window.addEventListener('pageshow', async e => {
    if (!e.persisted) return;
    await syncNavAuth();
  });
})();
