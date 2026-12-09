'use strict';

(() => {
  const STATUS_LABELS = {
    CONFIRMED: 'Confirmed',
    PREPARING_ORDER: 'Preparing',
    DISPATCHED: 'Dispatched',
    DELIVERED: 'Delivered',
    CANCELLED: 'Cancelled'
  };

  function escHtml(text) {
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
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function renderKpis(kpis) {
    const prodVal = document.getElementById('kpi-products-value');
    const prodNote = document.getElementById('kpi-products-note');
    const ordVal = document.getElementById('kpi-orders-value');
    const ordNote = document.getElementById('kpi-orders-note');
    const custVal = document.getElementById('kpi-customers-value');
    const custNote = document.getElementById('kpi-customers-note');
    const revVal = document.getElementById('kpi-revenue-value');
    const revNote = document.getElementById('kpi-revenue-note');

    if (prodVal) prodVal.textContent = Number(kpis.totalProducts || 0).toLocaleString('en-IN');
    if (prodNote) prodNote.textContent = 'Active items in MongoDB catalog';

    if (ordVal) ordVal.textContent = Number(kpis.totalOrders || 0).toLocaleString('en-IN');
    if (ordNote) {
      const active = Number(kpis.activeOrders || 0);
      const cancelled = Number(kpis.cancelledOrders || 0);
      ordNote.textContent = `${active} active · ${cancelled} cancelled`;
    }

    if (custVal) custVal.textContent = Number(kpis.totalCustomers || 0).toLocaleString('en-IN');
    if (custNote) custNote.textContent = 'Registered customer accounts';

    if (revVal) revVal.textContent = formatMoney(kpis.totalRevenue || 0);
    if (revNote) {
      revNote.textContent = `Paid: ${formatMoney(kpis.paidRevenue || 0)} · Pending: ${formatMoney(kpis.pendingRevenue || 0)}`;
    }
  }

  function renderRecentOrders(orders) {
    const container = document.getElementById('recent-orders-body');
    if (!container) return;

    if (!Array.isArray(orders) || !orders.length) {
      container.innerHTML = '<div class="empty-panel"><p>No customer orders have been placed yet.</p></div>';
      return;
    }

    container.innerHTML = `
      <div class="table-scroll">
        <table class="admin-table">
          <thead>
            <tr>
              <th>Order ID</th>
              <th>Customer</th>
              <th>Items</th>
              <th>Total</th>
              <th>Payment</th>
              <th>Status</th>
              <th>Date</th>
            </tr>
          </thead>
          <tbody>
            ${orders.map(o => {
              const statusKey = String(o.orderStatus || 'CONFIRMED');
              const statusLabel = STATUS_LABELS[statusKey] || statusKey;
              const payKey = String(o.paymentStatus || 'PENDING').toLowerCase();
              return `
                <tr>
                  <td><strong>${escHtml(o.orderId)}</strong></td>
                  <td>${escHtml(o.customerName || 'Customer')}</td>
                  <td>${Number(o.itemCount || 0)}</td>
                  <td><strong>${formatMoney(o.totalAmount || 0)}</strong></td>
                  <td><span class="dash-pill dash-pay-${escHtml(payKey)}">${escHtml(o.paymentStatus || 'PENDING')}</span></td>
                  <td><span class="dash-pill dash-status-${escHtml(statusKey.toLowerCase())}">${escHtml(statusLabel)}</span></td>
                  <td>${escHtml(formatDate(o.createdAt))}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderSalesOverview(overview) {
    const container = document.getElementById('sales-overview-body');
    const tagEl = document.getElementById('sales-overview-tag');
    if (!container) return;

    const totalRev = Number(overview.totalRevenue || 0);
    const paidRev = Number(overview.paidRevenue || 0);
    const pendingRev = Number(overview.pendingRevenue || 0);
    const paidPct = totalRev > 0 ? Math.round((paidRev / totalRev) * 100) : 0;
    const pendingPct = totalRev > 0 ? Math.max(0, 100 - paidPct) : 0;
    const statusCounts = overview.statusCounts || {};
    const daily = Array.isArray(overview.dailyTrend) ? overview.dailyTrend : [];

    if (tagEl) tagEl.textContent = `${paidPct}% Paid`;

    if (totalRev === 0 && !daily.length && Object.values(statusCounts).every(v => !v)) {
      container.innerHTML = '<div class="empty-panel"><p>No non-cancelled sales data recorded yet.</p></div>';
      return;
    }

    const maxDayRev = Math.max(1, ...daily.map(d => Number(d.revenue || 0)));

    container.innerHTML = `
      <div class="dash-revenue-split">
        <div class="dash-split-bar" aria-label="Paid vs Pending revenue split">
          <span class="dash-split-paid" style="width:${paidPct}%"></span>
          <span class="dash-split-pending" style="width:${pendingPct}%"></span>
        </div>
        <div class="dash-split-legend">
          <span><i class="dot-paid"></i>Paid: <strong>${formatMoney(paidRev)}</strong></span>
          <span><i class="dot-pending"></i>Pending COD: <strong>${formatMoney(pendingRev)}</strong></span>
        </div>
      </div>

      <div class="dash-status-grid">
        ${Object.entries(STATUS_LABELS).map(([key, label]) => `
          <div class="dash-status-item">
            <span>${escHtml(label)}</span>
            <strong>${Number(statusCounts[key] || 0)}</strong>
          </div>
        `).join('')}
      </div>

      ${daily.length ? `
        <div class="dash-trend">
          <p class="dash-subhead">Recent Sales Days (Excl. Cancelled)</p>
          ${daily.map(d => {
            const pct = Math.max(6, Math.round((Number(d.revenue || 0) / maxDayRev) * 100));
            return `
              <div class="dash-trend-row">
                <span class="dash-trend-date">${escHtml(d.date)}</span>
                <div class="dash-trend-track"><span class="dash-trend-fill" style="width:${pct}%"></span></div>
                <strong class="dash-trend-val">${formatMoney(d.revenue || 0)}</strong>
              </div>
            `;
          }).join('')}
        </div>
      ` : ''}
    `;
  }

  function renderPopularProducts(items) {
    const container = document.getElementById('popular-products-body');
    if (!container) return;

    if (!Array.isArray(items) || !items.length) {
      container.innerHTML = '<div class="empty-panel"><p>Popular products will appear once non-cancelled orders are placed.</p></div>';
      return;
    }

    container.innerHTML = `
      <ul class="dash-popular-list">
        ${items.map((p, idx) => {
          const imgSrc = p.image
            ? (p.image.startsWith('/') || p.image.startsWith('http') ? p.image : `/${p.image}`)
            : '/assets/alankar-emblem.png';
          return `
            <li class="dash-popular-item">
              <span class="dash-rank">0${idx + 1}</span>
              <img class="prod-thumb" src="${escHtml(imgSrc)}" alt="${escHtml(p.name)}" onerror="this.src='/assets/alankar-emblem.png'">
              <div class="dash-popular-meta">
                <strong>${escHtml(p.name)}</strong>
                <small>${Number(p.unitsSold || 0)} unit${Number(p.unitsSold || 0) === 1 ? '' : 's'} sold</small>
              </div>
              <strong class="dash-popular-rev">${formatMoney(p.revenue || 0)}</strong>
            </li>
          `;
        }).join('')}
      </ul>
    `;
  }

  async function loadDashboard() {
    const errBox = document.getElementById('dashboard-error');
    const errText = document.getElementById('dashboard-error-text');
    if (errBox) errBox.hidden = true;

    try {
      const res = await fetch('/api/admin/dashboard', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store'
      });
      if (res.status === 401 || res.status === 403) return;
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to load dashboard analytics.');
      }

      renderKpis(data.kpis || {});
      renderRecentOrders(data.recentOrders || []);
      renderSalesOverview(data.salesOverview || {});
      renderPopularProducts(data.popularProducts || []);
    } catch (err) {
      if (errText) errText.textContent = err.message || 'Unable to load dashboard analytics.';
      if (errBox) errBox.hidden = false;
      ['recent-orders-body', 'sales-overview-body', 'popular-products-body'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = '<div class="empty-panel"><p>Unable to load data right now.</p></div>';
      });
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('dashboard-retry-btn')?.addEventListener('click', loadDashboard);
    loadDashboard();
  });
})();
