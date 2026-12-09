'use strict';

(() => {
  const LOGIN_REDIRECT = '/login.html?next=/admin/collections.html';
  const FALLBACK_IMAGE = '/assets/alankar-emblem.png';

  let currentCollections = [];
  let availableProducts = [];
  let selectedProductIds = new Set();
  let editingCollectionId = null;
  let deletingCollectionId = null;
  let toastTimer = null;
  let searchTimer = null;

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

  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = String(text ?? '');
    return div.innerHTML;
  }

  function resolveImageSrc(src) {
    if (!src) return FALLBACK_IMAGE;
    if (src.startsWith('/') || src.startsWith('http://') || src.startsWith('https://')) {
      return src;
    }
    return `/${src}`;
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

    const setOpen = open => {
      sidebar.classList.toggle('open', open);
      backdrop.hidden = !open;
      toggleBtn.setAttribute('aria-expanded', String(open));
    };

    toggleBtn.addEventListener('click', () => setOpen(true));
    closeBtn?.addEventListener('click', () => setOpen(false));
    backdrop.addEventListener('click', () => setOpen(false));
  }

  async function loadAvailableProducts() {
    const res = await fetch('/api/admin/products?sort=name', {
      method: 'GET',
      credentials: 'same-origin'
    });
    if (!handleAuthStatus(res)) return;
    if (!res.ok) {
      availableProducts = [];
      return;
    }
    const data = await res.json().catch(() => ({}));
    availableProducts = data.products || [];
  }

  function updateSelectedCount() {
    const badge = document.getElementById('c-products-count');
    if (badge) {
      badge.textContent = `${selectedProductIds.size} selected`;
    }
  }

  function renderProductPicker() {
    const listEl = document.getElementById('c-products-list');
    const q = (document.getElementById('c-product-search')?.value || '').trim().toLowerCase();
    updateSelectedCount();

    if (!availableProducts.length) {
      listEl.innerHTML = '<p class="prod-sub">No products exist in the catalog yet.</p>';
      return;
    }

    const filtered = availableProducts.filter(p =>
      !q || `${p.name} ${p.sku} ${p.category}`.toLowerCase().includes(q)
    );

    if (!filtered.length) {
      listEl.innerHTML = '<p class="prod-sub">No matching products.</p>';
      return;
    }

    listEl.innerHTML = filtered.map(p => {
      const checked = selectedProductIds.has(p.id) ? 'checked' : '';
      return `
        <label class="product-picker-item">
          <input type="checkbox" value="${escapeHtml(p.id)}" ${checked}>
          <img class="prod-thumb" src="${escapeHtml(resolveImageSrc(p.image))}" alt="${escapeHtml(p.name)}" loading="lazy" onerror="this.src='/assets/alankar-emblem.png'">
          <span class="product-picker-meta">
            <strong class="prod-name">${escapeHtml(p.name)}</strong>
            <small class="prod-sub">${escapeHtml(p.sku || 'No SKU')} · ${escapeHtml(p.category || '')}</small>
          </span>
        </label>
      `;
    }).join('');
  }

  function renderCollections(items) {
    const loadingEl = document.getElementById('collections-loading');
    const emptyEl = document.getElementById('collections-empty');
    const wrapEl = document.getElementById('collections-table-wrap');
    const tbody = document.getElementById('collections-tbody');

    loadingEl.hidden = true;
    if (!items.length) {
      wrapEl.hidden = true;
      emptyEl.hidden = false;
      tbody.innerHTML = '';
      return;
    }

    emptyEl.hidden = true;
    wrapEl.hidden = false;

    tbody.innerHTML = items.map(c => {
      const imgSrc = resolveImageSrc(c.bannerImage);
      const count = Number(c.productCount ?? (c.productIds || []).length);
      const statusBadge = c.active
        ? '<span class="badge-pill badge-in">Active</span>'
        : '<span class="badge-pill badge-out">Inactive</span>';
      const toggleLabel = c.active ? 'Deactivate' : 'Activate';

      return `
        <tr>
          <td>
            <div class="prod-cell">
              <img class="collection-banner-thumb" src="${escapeHtml(imgSrc)}" alt="${escapeHtml(c.name)}" loading="lazy" onerror="this.src='/assets/alankar-emblem.png'">
              <div>
                <span class="prod-name">${escapeHtml(c.name)}</span>
                <span class="prod-sub">${escapeHtml(c.id)}</span>
              </div>
            </div>
          </td>
          <td class="collection-desc-cell">${escapeHtml(c.description || '')}</td>
          <td><span class="badge-pill badge-gold">${count} ${count === 1 ? 'Piece' : 'Pieces'}</span></td>
          <td>${statusBadge}</td>
          <td>
            <div class="row-actions">
              <button type="button" class="btn btn-outline btn-sm" data-toggle-status="${escapeHtml(c.id)}">${toggleLabel}</button>
              <button type="button" class="btn btn-outline btn-sm" data-edit="${escapeHtml(c.id)}">Edit</button>
              <button type="button" class="btn btn-danger btn-sm" data-delete="${escapeHtml(c.id)}">Delete</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  async function loadCollections() {
    const search = document.getElementById('coll-search').value.trim();
    const active = document.getElementById('coll-status').value;
    const sort = document.getElementById('coll-sort').value;

    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (active !== 'all') params.set('active', active);
    if (sort) params.set('sort', sort);

    document.getElementById('collections-loading').hidden = false;
    document.getElementById('collections-empty').hidden = true;
    document.getElementById('collections-table-wrap').hidden = true;

    const res = await fetch(`/api/admin/collections?${params.toString()}`, {
      method: 'GET',
      credentials: 'same-origin'
    });
    if (!handleAuthStatus(res)) return;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      document.getElementById('collections-loading').textContent = data.error || 'Failed to load collections.';
      return;
    }
    currentCollections = data.collections || [];
    renderCollections(currentCollections);
  }

  function openCollectionModal(coll = null) {
    const modal = document.getElementById('collection-modal');
    const errEl = document.getElementById('collection-form-error');
    errEl.hidden = true;
    errEl.textContent = '';

    editingCollectionId = coll ? coll.id : null;
    document.getElementById('collection-modal-title').textContent = coll ? `Edit ${coll.name}` : 'Add Collection';
    document.getElementById('c-name').value = coll?.name || '';
    document.getElementById('c-description').value = coll?.description || '';
    document.getElementById('c-banner').value = coll?.bannerImage || '';
    document.getElementById('c-banner-preview').src = resolveImageSrc(coll?.bannerImage || '');
    document.getElementById('c-banner-file').value = '';
    document.getElementById('c-active').checked = coll ? Boolean(coll.active) : true;
    document.getElementById('c-product-search').value = '';

    selectedProductIds = new Set(Array.isArray(coll?.productIds) ? coll.productIds : []);
    renderProductPicker();
    modal.showModal();
  }

  async function handleBannerUpload(file) {
    const errEl = document.getElementById('collection-form-error');
    errEl.hidden = true;
    const formData = new FormData();
    formData.append('image', file);

    const res = await fetch('/api/admin/collections/upload', {
      method: 'POST',
      credentials: 'same-origin',
      body: formData
    });
    if (!handleAuthStatus(res)) return;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      errEl.textContent = data.error || 'Banner upload failed.';
      errEl.hidden = false;
      return;
    }
    document.getElementById('c-banner').value = data.url;
    document.getElementById('c-banner-preview').src = resolveImageSrc(data.url);
    showToast('Banner image uploaded.');
  }

  async function handleFormSubmit(e) {
    e.preventDefault();
    const errEl = document.getElementById('collection-form-error');
    const saveBtn = document.getElementById('save-collection-btn');
    errEl.hidden = true;

    const payload = {
      name: document.getElementById('c-name').value.trim(),
      description: document.getElementById('c-description').value.trim(),
      bannerImage: document.getElementById('c-banner').value.trim(),
      active: document.getElementById('c-active').checked,
      productIds: [...selectedProductIds]
    };

    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';
    try {
      const url = editingCollectionId
        ? `/api/admin/collections/${encodeURIComponent(editingCollectionId)}`
        : '/api/admin/collections';
      const method = editingCollectionId ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!handleAuthStatus(res)) return;
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        errEl.textContent = data.error || 'Could not save collection.';
        errEl.hidden = false;
        return;
      }

      document.getElementById('collection-modal').close();
      showToast(editingCollectionId ? 'Collection updated.' : 'Collection created.');
      await loadCollections();
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Collection';
    }
  }

  async function toggleCollectionStatus(collectionId, triggerBtn) {
    const coll = currentCollections.find(c => c.id === collectionId);
    if (!coll) return;
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      const res = await fetch(`/api/admin/collections/${encodeURIComponent(collectionId)}/status`, {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: !coll.active })
      });
      if (!handleAuthStatus(res)) return;
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Unable to update status.');
        return;
      }
      showToast(!coll.active ? 'Collection activated.' : 'Collection deactivated.');
      await loadCollections();
    } finally {
      if (triggerBtn) triggerBtn.disabled = false;
    }
  }

  async function confirmDelete() {
    if (!deletingCollectionId) return;
    const btn = document.getElementById('confirm-delete-collection-btn');
    btn.disabled = true;
    try {
      const res = await fetch(`/api/admin/collections/${encodeURIComponent(deletingCollectionId)}`, {
        method: 'DELETE',
        credentials: 'same-origin'
      });
      if (!handleAuthStatus(res)) return;
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Failed to delete collection.');
        return;
      }
      document.getElementById('delete-collection-modal').close();
      showToast('Collection deleted.');
      await loadCollections();
    } finally {
      deletingCollectionId = null;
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

      document.getElementById('add-collection-btn').addEventListener('click', () => openCollectionModal(null));
      document.getElementById('close-collection-modal').addEventListener('click', () => document.getElementById('collection-modal').close());
      document.getElementById('cancel-collection-modal').addEventListener('click', () => document.getElementById('collection-modal').close());
      document.getElementById('collection-form').addEventListener('submit', handleFormSubmit);

      document.getElementById('c-banner').addEventListener('input', e => {
        document.getElementById('c-banner-preview').src = resolveImageSrc(e.target.value.trim());
      });
      document.getElementById('c-banner-file').addEventListener('change', e => {
        const file = e.target.files?.[0];
        if (file) handleBannerUpload(file);
      });

      document.getElementById('c-product-search').addEventListener('input', renderProductPicker);
      document.getElementById('c-products-list').addEventListener('change', e => {
        const cb = e.target.closest('input[type="checkbox"]');
        if (!cb) return;
        if (cb.checked) {
          selectedProductIds.add(cb.value);
        } else {
          selectedProductIds.delete(cb.value);
        }
        updateSelectedCount();
      });

      document.getElementById('collections-tbody').addEventListener('click', e => {
        const toggleBtn = e.target.closest('[data-toggle-status]');
        if (toggleBtn) {
          toggleCollectionStatus(toggleBtn.dataset.toggleStatus, toggleBtn);
          return;
        }
        const editBtn = e.target.closest('[data-edit]');
        if (editBtn) {
          const coll = currentCollections.find(c => c.id === editBtn.dataset.edit);
          if (coll) openCollectionModal(coll);
          return;
        }
        const delBtn = e.target.closest('[data-delete]');
        if (delBtn) {
          const coll = currentCollections.find(c => c.id === delBtn.dataset.delete);
          if (!coll) return;
          deletingCollectionId = coll.id;
          document.getElementById('delete-collection-text').textContent =
            `Delete "${coll.name}"? Assigned products remain untouched in the catalog.`;
          document.getElementById('delete-collection-modal').showModal();
        }
      });

      document.getElementById('cancel-delete-collection-btn').addEventListener('click', () => {
        deletingCollectionId = null;
        document.getElementById('delete-collection-modal').close();
      });
      document.getElementById('confirm-delete-collection-btn').addEventListener('click', confirmDelete);

      document.getElementById('coll-search').addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(loadCollections, 250);
      });
      document.getElementById('coll-status').addEventListener('change', loadCollections);
      document.getElementById('coll-sort').addEventListener('change', loadCollections);

      await Promise.all([loadAvailableProducts(), loadCollections()]);
    } catch {
      window.location.replace(LOGIN_REDIRECT);
    }
  });
})();
