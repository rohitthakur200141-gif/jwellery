'use strict';

(() => {
  const LOGIN_REDIRECT = '/login.html?next=/orders.html';
  const TRACKING_STEPS = [
    { key: 'CONFIRMED', label: 'Order Confirmed' },
    { key: 'PREPARING_ORDER', label: 'Preparing Jewellery' },
    { key: 'DISPATCHED', label: 'Dispatched' },
    { key: 'DELIVERED', label: 'Delivered' }
  ];

  function renderTrackingTimeline(status, updatedAt) {
    if (status === 'CANCELLED') {
      return `
        <div class="tracking-cancelled">
          <strong>Order Cancelled</strong>
          <span>Last updated: ${escapeHtml(formatDate(updatedAt))}</span>
        </div>
      `;
    }
    const currentIdx = TRACKING_STEPS.findIndex(s => s.key === status);
    const activeIdx = currentIdx >= 0 ? currentIdx : 0;
    const stepsHtml = TRACKING_STEPS.map((step, idx) => {
      const cls = idx < activeIdx ? 'done' : idx === activeIdx ? 'done current' : '';
      return `
        <div class="tracking-step ${cls}">
          <span class="tracking-dot" aria-hidden="true"></span>
          <small>${escapeHtml(step.label)}</small>
        </div>
      `;
    }).join('');
    return `<div class="tracking-timeline" aria-label="Order tracking">${stepsHtml}</div>`;
  }

  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = String(text ?? '');
    return div.innerHTML;
  }

  function formatMoney(n) {
    return '₹' + Number(n || 0).toLocaleString('en-IN');
  }

  function formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  async function openOrderDetail(orderId) {
    const res = await fetch(`/api/orders/my/${encodeURIComponent(orderId)}`, {
      method: 'GET',
      credentials: 'same-origin'
    });
    if (res.status === 401) {
      window.location.replace(LOGIN_REDIRECT);
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.order) return;

    const o = data.order;
    const addr = o.address || {};
    const itemsHtml = (o.items || []).map(it => `
      <div class="session-row">
        <span>${escapeHtml(it.name)} (${escapeHtml(it.size || 'One size')} · Qty ${escapeHtml(it.qty || 1)})</span>
        <strong>${formatMoney((it.price || 0) * (it.qty || 1))}</strong>
      </div>
    `).join('');

    document.getElementById('my-order-modal-title').textContent = o.orderId;
    document.getElementById('my-order-modal-body').innerHTML = `
      ${renderTrackingTimeline(o.orderStatus, o.updatedAt || o.createdAt)}
      <div class="session-card">
        <div class="session-row"><span>Order Status</span><strong>${escapeHtml((o.orderStatus || '').replaceAll('_', ' '))}</strong></div>
        <div class="session-row"><span>Payment</span><strong>${escapeHtml(o.paymentMethod || 'COD')} (${escapeHtml(o.paymentStatus || 'PENDING')})</strong></div>
        <div class="session-row"><span>Delivery Address</span><strong>${escapeHtml([addr.street, addr.city, addr.state, addr.pincode].filter(Boolean).join(', '))}</strong></div>
        <div class="session-row"><span>Total Amount</span><strong>${formatMoney(o.totalAmount)}</strong></div>
      </div>
      <div class="session-card">${itemsHtml}</div>
    `;
    document.getElementById('my-order-modal').showModal();
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const loadingEl = document.getElementById('my-orders-loading');
    const errorEl = document.getElementById('my-orders-error');
    const emptyEl = document.getElementById('my-orders-empty');
    const listEl = document.getElementById('my-orders-list');

    document.getElementById('close-my-order-modal')?.addEventListener('click', () => {
      document.getElementById('my-order-modal').close();
    });

    try {
      const res = await fetch('/api/orders/my', {
        method: 'GET',
        credentials: 'same-origin'
      });

      if (res.status === 401) {
        window.location.replace(LOGIN_REDIRECT);
        return;
      }

      const data = await res.json().catch(() => ({}));
      loadingEl.hidden = true;

      if (!res.ok) {
        errorEl.textContent = data.error || 'Unable to load your orders.';
        errorEl.hidden = false;
        return;
      }

      const orders = data.orders || [];
      if (!orders.length) {
        emptyEl.hidden = false;
        return;
      }

      listEl.hidden = false;
      listEl.innerHTML = orders.map(o => `
        <div class="session-card" style="margin-bottom:14px;">
          <div class="session-row">
            <span>${escapeHtml(o.orderId)} · ${escapeHtml(formatDate(o.createdAt))}</span>
            <strong>${formatMoney(o.totalAmount)}</strong>
          </div>
          <div class="session-row">
            <span>Status: ${escapeHtml((o.orderStatus || '').replaceAll('_', ' '))} · Payment: ${escapeHtml(o.paymentStatus)}</span>
            <button type="button" class="auth-nav-link" data-my-order="${escapeHtml(o.orderId)}">View Details</button>
          </div>
        </div>
      `).join('');

      listEl.addEventListener('click', e => {
        const btn = e.target.closest('[data-my-order]');
        if (btn) openOrderDetail(btn.dataset.myOrder);
      });
    } catch {
      loadingEl.hidden = true;
      errorEl.textContent = 'Network error while loading your orders.';
      errorEl.hidden = false;
    }
  });
})();
