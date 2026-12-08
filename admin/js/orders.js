'use strict';

(() => {
  const LOGIN_REDIRECT = '/login.html?next=/admin/orders.html';
  const ORDER_STATUSES = ['CONFIRMED', 'PREPARING_ORDER', 'DISPATCHED', 'DELIVERED', 'CANCELLED'];

  let toastTimer = null;
  let searchTimer = null;
  let deletingOrderId = null;

  function showToast(msg) {
    const el = document.getElementById('admin-toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 3000);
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

  function paymentBadgeClass(status) {
    if (status === 'PAID') return 'badge-in';
    if (status === 'FAILED') return 'badge-out';
    return 'badge-gold';
  }

  function renderOrders(list) {
    const loading = document.getElementById('orders-loading');
    const empty = document.getElementById('orders-empty');
    const wrap = document.getElementById('orders-table-wrap');
    const tbody = document.getElementById('orders-tbody');

    loading.hidden = true;
    if (!list.length) {
      empty.hidden = false;
      wrap.hidden = true;
      tbody.innerHTML = '';
      return;
    }

    empty.hidden = true;
    wrap.hidden = false;
    tbody.innerHTML = list.map(o => {
      const customerName = o.customer?.name || 'Guest';
      const customerContact = o.customer?.email || o.customer?.phone || '';
      const optionsHtml = ORDER_STATUSES.map(st =>
        `<option value="${st}" ${o.orderStatus === st ? 'selected' : ''}>${st.replaceAll('_', ' ')}</option>`
      ).join('');

      return `
        <tr>
          <td>
            <code class="sku-code">${escapeHtml(o.orderId)}</code>
            <span class="prod-sub">${escapeHtml(formatDate(o.createdAt))}</span>
          </td>
          <td>
            <span class="prod-name">${escapeHtml(customerName)}</span>
            <span class="prod-sub">${escapeHtml(customerContact)}</span>
          </td>
          <td><strong>${formatPrice(o.totalAmount)}</strong></td>
          <td>
            <span class="badge-pill ${paymentBadgeClass(o.paymentStatus)}">${escapeHtml(o.paymentStatus)}</span>
            <span class="prod-sub">${escapeHtml(o.paymentMethod || 'COD')}</span>
          </td>
          <td>
            <select class="toolbar-select" data-order-status="${escapeHtml(o.orderId)}" aria-label="Order status for ${escapeHtml(o.orderId)}">
              ${optionsHtml}
            </select>
          </td>
          <td>
            <div class="row-actions">
              <button type="button" class="btn btn-outline btn-sm" data-view-order="${escapeHtml(o.orderId)}">View Details</button>
              <button type="button" class="btn btn-danger btn-sm" data-delete-order="${escapeHtml(o.orderId)}">Delete</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  async function loadOrders() {
    const params = new URLSearchParams();
    const search = document.getElementById('order-search').value.trim();
    const status = document.getElementById('order-status-filter').value;
    const paymentStatus = document.getElementById('payment-status-filter').value;

    if (search) params.set('search', search);
    if (status && status !== 'all') params.set('status', status);
    if (paymentStatus && paymentStatus !== 'all') params.set('paymentStatus', paymentStatus);

    document.getElementById('orders-loading').hidden = false;
    document.getElementById('orders-empty').hidden = true;
    document.getElementById('orders-table-wrap').hidden = true;

    const res = await fetch(`/api/admin/orders?${params.toString()}`, {
      method: 'GET',
      credentials: 'same-origin'
    });
    if (!handleAuthStatus(res)) return;
    const data = await res.json();
    if (!res.ok) {
      document.getElementById('orders-loading').textContent = data.error || 'Failed to load orders.';
      return;
    }
    renderOrders(data.orders || []);
  }

  async function updateOrderStatus(orderId, orderStatus) {
    const res = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}/status`, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderStatus })
    });
    if (!handleAuthStatus(res)) return;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(data.error || 'Could not update order status.');
      await loadOrders();
      return;
    }
    showToast(`Order ${orderId} updated to ${orderStatus.replaceAll('_', ' ')}.`);
  }

  async function openOrderModal(orderId) {
    const res = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}`, {
      method: 'GET',
      credentials: 'same-origin'
    });
    if (!handleAuthStatus(res)) return;
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.order) {
      showToast(data.error || 'Could not load order details.');
      return;
    }

    const o = data.order;
    const addr = o.address || {};
    const cust = o.customer || {};
    const itemsHtml = (o.items || []).map(it => `
      <div class="order-item-row">
        <div>
          <strong>${escapeHtml(it.name || 'Jewellery Item')}</strong>
          <span class="prod-sub">SKU: ${escapeHtml(it.sku || '—')} · Size: ${escapeHtml(it.size || 'One size')} · Finish: ${escapeHtml(it.finish || '—')} · Qty: ${escapeHtml(it.qty || 1)}</span>
        </div>
        <strong>${formatPrice((it.price || 0) * (it.qty || 1))}</strong>
      </div>
    `).join('') || '<p class="prod-sub">No items recorded.</p>';

    document.getElementById('order-modal-title').textContent = `Order ${o.orderId}`;
    document.getElementById('order-modal-body').innerHTML = `
      <div class="order-detail-grid">
        <div class="order-box">
          <h3>Customer</h3>
          <p><strong>${escapeHtml(cust.name || '—')}</strong></p>
          <p>${escapeHtml(cust.email || '—')}</p>
          <p>${escapeHtml(cust.phone || '—')}</p>
        </div>
        <div class="order-box">
          <h3>Shipping Address</h3>
          <p>${escapeHtml(addr.street || '—')}</p>
          <p>${escapeHtml([addr.city, addr.state, addr.pincode].filter(Boolean).join(', ') || '—')}</p>
        </div>
        <div class="order-box">
          <h3>Payment (Read-only)</h3>
          <p>Method: <strong>${escapeHtml(o.paymentMethod || 'COD')}</strong></p>
          <p>Status: <span class="badge-pill ${paymentBadgeClass(o.paymentStatus)}">${escapeHtml(o.paymentStatus)}</span></p>
        </div>
        <div class="order-box">
          <h3>Fulfillment</h3>
          <p>Status: <strong>${escapeHtml((o.orderStatus || '').replaceAll('_', ' '))}</strong></p>
          <p>Total: <strong>${formatPrice(o.totalAmount)}</strong></p>
        </div>
      </div>
      <div class="order-items-list">${itemsHtml}</div>
    `;
    document.getElementById('order-modal').showModal();
  }

  async function confirmDeleteOrder() {
    if (!deletingOrderId) return;
    const btn = document.getElementById('confirm-delete-order-btn');
    btn.disabled = true;
    try {
      const res = await fetch(`/api/admin/orders/${encodeURIComponent(deletingOrderId)}`, {
        method: 'DELETE',
        credentials: 'same-origin'
      });
      if (!handleAuthStatus(res)) return;
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Could not delete order.');
        return;
      }
      document.getElementById('delete-order-modal').close();
      showToast(`Order ${deletingOrderId} deleted.`);
      await loadOrders();
    } finally {
      deletingOrderId = null;
      btn.disabled = false;
    }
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

      document.getElementById('orders-tbody').addEventListener('change', e => {
        const sel = e.target.closest('[data-order-status]');
        if (sel) updateOrderStatus(sel.dataset.orderStatus, sel.value);
      });

      document.getElementById('orders-tbody').addEventListener('click', e => {
        const viewBtn = e.target.closest('[data-view-order]');
        if (viewBtn) {
          openOrderModal(viewBtn.dataset.viewOrder);
          return;
        }
        const delBtn = e.target.closest('[data-delete-order]');
        if (delBtn) {
          deletingOrderId = delBtn.dataset.deleteOrder;
          document.getElementById('delete-order-text').textContent = `Delete order ${deletingOrderId}? Only orders with PENDING payment status can be deleted.`;
          document.getElementById('delete-order-modal').showModal();
        }
      });

      document.getElementById('cancel-delete-order-btn').addEventListener('click', () => {
        deletingOrderId = null;
        document.getElementById('delete-order-modal').close();
      });
      document.getElementById('confirm-delete-order-btn').addEventListener('click', confirmDeleteOrder);

      document.getElementById('close-order-modal').addEventListener('click', () => document.getElementById('order-modal').close());
      document.getElementById('done-order-modal').addEventListener('click', () => document.getElementById('order-modal').close());
      document.getElementById('print-order-btn').addEventListener('click', () => window.print());

      document.getElementById('order-search').addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(loadOrders, 250);
      });
      document.getElementById('order-status-filter').addEventListener('change', loadOrders);
      document.getElementById('payment-status-filter').addEventListener('change', loadOrders);

      await loadOrders();
    } catch {
      window.location.replace(LOGIN_REDIRECT);
    }
  });
})();
