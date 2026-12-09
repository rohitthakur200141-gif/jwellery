'use strict';

(() => {
  const LOGIN_REDIRECT = '/login.html?next=/admin/customers.html';
  let currentPage = 1;
  let totalPages = 1;
  let searchTimer = null;

  function showToast(msg) {
    const el = document.getElementById('admin-toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    setTimeout(() => { el.hidden = true; }, 3000);
  }

  function handleAuthStatus(res) {
    if (res.status === 401) {
      window.location.replace(LOGIN_REDIRECT);
      return false;
    }
    if (res.status === 403) {
      document.getElementById('admin-shell').hidden = true;
      document.getElementById('admin-loading').hidden = true;
      document.getElementById('admin-denied').hidden = false;
      return false;
    }
    return true;
  }

  async function verifyAdminSession() {
    const res = await fetch('/api/admin/health', { method: 'GET', credentials: 'same-origin' });
    if (res.status === 401) {
      window.location.replace(LOGIN_REDIRECT);
      return false;
    }
    if (res.status === 403 || !res.ok) return null;
    return true;
  }

  async function fetchCurrentUser() {
    const res = await fetch('/api/auth/me', { method: 'GET', credentials: 'same-origin' });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.authenticated ? data.user : null;
  }

  async function performLogout(btn) {
    if (btn) btn.disabled = true;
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

  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = String(text ?? '');
    return div.innerHTML;
  }

  function formatPrice(val) {
    return '₹' + Number(val || 0).toLocaleString('en-IN');
  }

  function formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function renderCustomers(data) {
    const loading = document.getElementById('cust-loading');
    const empty = document.getElementById('cust-empty');
    const wrap = document.getElementById('cust-table-wrap');
    const tbody = document.getElementById('cust-tbody');
    const pagEl = document.getElementById('cust-pagination');

    loading.hidden = true;
    const list = data.customers || [];
    totalPages = data.totalPages || 1;
    currentPage = data.page || 1;

    if (!list.length) {
      empty.hidden = false;
      wrap.hidden = true;
      pagEl.hidden = true;
      tbody.innerHTML = '';
      return;
    }

    empty.hidden = true;
    wrap.hidden = false;
    pagEl.hidden = false;
    document.getElementById('cust-page-info').textContent = `Page ${currentPage} of ${totalPages}`;
    document.getElementById('cust-prev-btn').disabled = currentPage <= 1;
    document.getElementById('cust-next-btn').disabled = currentPage >= totalPages;

    tbody.innerHTML = list.map(u => `
      <tr>
        <td>
          <span class="prod-name">${escapeHtml(u.name || '—')}</span>
          <span class="prod-sub">${escapeHtml(u.email)}</span>
        </td>
        <td>${escapeHtml(u.phone || '—')}</td>
        <td>${escapeHtml(formatDate(u.createdAt))}</td>
        <td><strong>${escapeHtml(u.totalOrders)}</strong></td>
        <td><strong>${formatPrice(u.totalSpending)}</strong></td>
        <td>
          <button type="button" class="btn btn-outline btn-sm" data-view-cust="${escapeHtml(u.id)}">View Details</button>
        </td>
      </tr>
    `).join('');
  }

  async function loadCustomers() {
    const params = new URLSearchParams();
    const search = document.getElementById('cust-search').value.trim();
    if (search) params.set('search', search);
    params.set('page', String(currentPage));
    params.set('limit', '15');

    document.getElementById('cust-loading').hidden = false;
    document.getElementById('cust-empty').hidden = true;
    document.getElementById('cust-table-wrap').hidden = true;

    const res = await fetch(`/api/admin/customers?${params.toString()}`, {
      method: 'GET',
      credentials: 'same-origin'
    });
    if (!handleAuthStatus(res)) return;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      document.getElementById('cust-loading').textContent = data.error || 'Failed to load customers.';
      return;
    }
    renderCustomers(data);
  }

  async function openCustomerModal(customerId) {
    const res = await fetch(`/api/admin/customers/${encodeURIComponent(customerId)}`, {
      method: 'GET',
      credentials: 'same-origin'
    });
    if (!handleAuthStatus(res)) return;
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.customer) {
      showToast(data.error || 'Could not load customer details.');
      return;
    }

    const u = data.customer;
    const addrs = u.savedAddresses || [];
    const addrHtml = addrs.length
      ? addrs.map(a => `<p>• <strong>${escapeHtml(a.label || 'Address')}</strong>${a.isDefault ? ' (Default)' : ''}: ${escapeHtml([a.street, a.city, a.state, a.pincode].filter(Boolean).join(', '))}</p>`).join('')
      : '<p>No saved addresses.</p>';

    const ordersHtml = (data.orders || []).map(o => `
      <div class="order-item-row">
        <div>
          <code class="sku-code">${escapeHtml(o.orderId)}</code>
          <span class="prod-sub">${escapeHtml(formatDate(o.createdAt))} · ${escapeHtml(o.paymentMethod)} (${escapeHtml(o.paymentStatus)}) · ${escapeHtml((o.orderStatus || '').replaceAll('_', ' '))}</span>
        </div>
        <div class="row-actions" style="align-items:center;">
          <strong>${formatPrice(o.totalAmount)}</strong>
          <a class="btn btn-outline btn-sm" href="/admin/orders.html">View Orders</a>
        </div>
      </div>
    `).join('') || '<p class="prod-sub">No orders placed yet.</p>';

    document.getElementById('customer-modal-title').textContent = u.name || u.email;
    document.getElementById('customer-modal-body').innerHTML = `
      <div class="order-detail-grid">
        <div class="order-box">
          <h3>Customer Profile</h3>
          <p><strong>${escapeHtml(u.name || '—')}</strong></p>
          <p>${escapeHtml(u.email || '—')}</p>
          <p>Phone: ${escapeHtml(u.phone || '—')}</p>
          <p>Joined: ${escapeHtml(formatDate(u.createdAt))}</p>
        </div>
        <div class="order-box">
          <h3>Order Summary</h3>
          <p>Total Orders: <strong>${escapeHtml(u.totalOrders)}</strong></p>
          <p>Total Spending: <strong>${formatPrice(u.totalSpending)}</strong></p>
        </div>
        <div class="order-box" style="grid-column: 1 / -1;">
          <h3>Saved Addresses</h3>
          ${addrHtml}
        </div>
      </div>
      <div class="order-items-list">${ordersHtml}</div>
    `;
    document.getElementById('customer-modal').showModal();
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
      if (authorized === false) return;
      if (authorized === null) {
        loadingEl.hidden = true;
        deniedEl.hidden = false;
        return;
      }

      const user = await fetchCurrentUser();
      const adminName = user?.name || user?.email || 'Administrator';
      document.getElementById('admin-welcome').textContent = `Welcome back, ${adminName.split(/\s+/)[0]}`;
      document.getElementById('admin-name').textContent = adminName;

      loadingEl.hidden = true;
      shellEl.hidden = false;
      initSidebarToggle();

      document.getElementById('cust-tbody').addEventListener('click', e => {
        const btn = e.target.closest('[data-view-cust]');
        if (btn) openCustomerModal(btn.dataset.viewCust);
      });

      document.getElementById('close-customer-modal').addEventListener('click', () => document.getElementById('customer-modal').close());
      document.getElementById('done-customer-modal').addEventListener('click', () => document.getElementById('customer-modal').close());

      document.getElementById('cust-search').addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          currentPage = 1;
          loadCustomers();
        }, 250);
      });

      document.getElementById('cust-prev-btn').addEventListener('click', () => {
        if (currentPage > 1) { currentPage--; loadCustomers(); }
      });
      document.getElementById('cust-next-btn').addEventListener('click', () => {
        if (currentPage < totalPages) { currentPage++; loadCustomers(); }
      });

      await loadCustomers();
    } catch {
      window.location.replace(LOGIN_REDIRECT);
    }
  });
})();
