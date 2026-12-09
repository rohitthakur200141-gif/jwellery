'use strict';

(() => {
  const LOGIN_REDIRECT = '/login.html?next=/admin/dashboard.html';

  async function verifyAdminSession() {
    const res = await fetch('/api/admin/health', {
      method: 'GET',
      credentials: 'same-origin'
    });

    if (res.status === 401) {
      window.location.replace(LOGIN_REDIRECT);
      return false;
    }

    if (res.status === 403 || !res.ok) {
      return null;
    }

    return true;
  }

  async function fetchCurrentUser() {
    const res = await fetch('/api/auth/me', {
      method: 'GET',
      credentials: 'same-origin'
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.authenticated ? data.user : null;
  }

  async function performLogout(triggerBtn) {
    if (triggerBtn) {
      triggerBtn.disabled = true;
    }
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' }
      });
    } finally {
      window.location.replace('/login.html');
    }
  }

  function initSidebarToggle() {
    const sidebar = document.getElementById('admin-sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    const toggleBtn = document.getElementById('sidebar-toggle');
    const closeBtn = document.getElementById('sidebar-close');

    if (!sidebar || !backdrop || !toggleBtn) return;

    function setOpen(open) {
      sidebar.classList.toggle('open', open);
      backdrop.hidden = !open;
      toggleBtn.setAttribute('aria-expanded', String(open));
    }

    toggleBtn.addEventListener('click', () => setOpen(true));
    closeBtn?.addEventListener('click', () => setOpen(false));
    backdrop.addEventListener('click', () => setOpen(false));
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const loadingEl = document.getElementById('admin-loading');
    const deniedEl = document.getElementById('admin-denied');
    const shellEl = document.getElementById('admin-shell');

    const deniedLogoutBtn = document.getElementById('denied-logout-btn');
    const sidebarLogoutBtn = document.getElementById('sidebar-logout-btn');
    const topbarLogoutBtn = document.getElementById('topbar-logout-btn');

    deniedLogoutBtn?.addEventListener('click', () => performLogout(deniedLogoutBtn));
    sidebarLogoutBtn?.addEventListener('click', () => performLogout(sidebarLogoutBtn));
    topbarLogoutBtn?.addEventListener('click', () => performLogout(topbarLogoutBtn));

    try {
      const authorized = await verifyAdminSession();
      if (authorized === false) {
        return; // Redirecting to login
      }

      if (authorized === null) {
        loadingEl.hidden = true;
        deniedEl.hidden = false;
        return;
      }

      const user = await fetchCurrentUser();
      const adminName = user?.name || user?.email || 'Administrator';
      const welcomeEl = document.getElementById('admin-welcome');
      const nameEl = document.getElementById('admin-name');
      if (welcomeEl) welcomeEl.textContent = `Welcome back, ${adminName.split(/\s+/)[0]}`;
      if (nameEl) nameEl.textContent = adminName;

      loadingEl.hidden = true;
      shellEl.hidden = false;
      initSidebarToggle();
    } catch {
      window.location.replace(LOGIN_REDIRECT);
    }
  });
})();
