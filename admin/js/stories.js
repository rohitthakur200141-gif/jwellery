'use strict';

(() => {
  const LOGIN_REDIRECT = '/login.html?next=/admin/stories.html';
  const FALLBACK_IMAGE = '/assets/alankar-emblem.png';

  let stories = [];
  let products = [];
  let editingStoryId = null;
  let deletingStoryId = null;
  let toastTimer = null;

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
      window.location.replace('/index.html');
      return false;
    }
    return true;
  }

  function resolveImageSrc(src) {
    if (!src || typeof src !== 'string') return FALLBACK_IMAGE;
    if (src.startsWith('/') || src.startsWith('http://') || src.startsWith('https://')) {
      return src;
    }
    return `/${src}`;
  }

  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = String(text ?? '');
    return div.innerHTML;
  }

  async function loadProductsForDropdown() {
    const res = await fetch('/api/admin/products', { method: 'GET', credentials: 'same-origin' });
    if (!handleAuthStatus(res)) return;
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    products = Array.isArray(data.products) ? data.products : [];
    const sel = document.getElementById('s-productId');
    if (!sel) return;
    if (!products.length) {
      sel.innerHTML = '<option value="">No products available</option>';
      return;
    }
    sel.innerHTML = products.map(p =>
      `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} (${escapeHtml(p.sku || p.category || '')})</option>`
    ).join('');
  }

  function renderStories() {
    const loading = document.getElementById('stories-loading');
    const empty = document.getElementById('stories-empty');
    const wrap = document.getElementById('stories-table-wrap');
    const tbody = document.getElementById('stories-tbody');

    loading.hidden = true;
    if (!stories.length) {
      empty.hidden = false;
      wrap.hidden = true;
      tbody.innerHTML = '';
      return;
    }

    empty.hidden = true;
    wrap.hidden = false;
    tbody.innerHTML = stories.map(s => {
      const statusBadge = s.active
        ? '<span class="badge-pill badge-in">Active</span>'
        : '<span class="badge-pill badge-out">Disabled</span>';
      const verifiedTag = s.verified
        ? '<span class="prod-sub">Verified Buyer</span>'
        : '<span class="prod-sub">Customer</span>';
      const toggleLabel = s.active ? 'Disable' : 'Enable';

      return `
        <tr>
          <td>
            <div class="prod-cell">
              <img class="prod-thumb" src="${escapeHtml(resolveImageSrc(s.image || s.productImage))}" alt="${escapeHtml(s.customerName)}" onerror="this.src='${FALLBACK_IMAGE}'">
              <div>
                <span class="prod-name">${escapeHtml(s.customerName)}</span>
                ${verifiedTag}
              </div>
            </div>
          </td>
          <td style="max-width:300px; white-space:normal; font-size:12.5px; color:#4b3f57;">${escapeHtml(s.quote)}</td>
          <td>
            <span class="prod-name">${escapeHtml(s.productName || s.productId)}</span>
            <span class="prod-sub">Order #${Number(s.order || 0)}</span>
          </td>
          <td><strong>★ ${escapeHtml(s.rating)}</strong></td>
          <td>${statusBadge}</td>
          <td>
            <div class="row-actions">
              <button type="button" class="btn btn-outline btn-sm" data-toggle="${escapeHtml(s.id)}">${toggleLabel}</button>
              <button type="button" class="btn btn-outline btn-sm" data-edit="${escapeHtml(s.id)}">Edit</button>
              <button type="button" class="btn btn-danger btn-sm" data-delete="${escapeHtml(s.id)}">Remove</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  async function loadStories() {
    document.getElementById('stories-loading').hidden = false;
    document.getElementById('stories-empty').hidden = true;
    document.getElementById('stories-table-wrap').hidden = true;

    const res = await fetch('/api/admin/customer-stories', { method: 'GET', credentials: 'same-origin' });
    if (!handleAuthStatus(res)) return;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      document.getElementById('stories-loading').textContent = data.error || 'Failed to load customer stories.';
      return;
    }
    stories = Array.isArray(data.stories) ? data.stories : [];
    renderStories();
  }

  function openStoryModal(story = null) {
    const modal = document.getElementById('story-modal');
    const errEl = document.getElementById('story-form-error');
    errEl.hidden = true;
    errEl.textContent = '';

    editingStoryId = story ? story.id : null;
    document.getElementById('story-modal-title').textContent = story ? `Edit ${story.customerName}` : 'Add Customer Story';
    document.getElementById('s-customerName').value = story?.customerName || '';
    document.getElementById('s-quote').value = story?.quote || '';
    document.getElementById('s-rating').value = story?.rating ?? 5;
    document.getElementById('s-order').value = story?.order ?? (stories.length + 1);
    document.getElementById('s-image').value = story?.image || '';
    document.getElementById('s-image-preview').src = resolveImageSrc(story?.image || '');
    document.getElementById('s-image-file').value = '';
    document.getElementById('s-verified').checked = story ? Boolean(story.verified) : true;
    document.getElementById('s-active').checked = story ? Boolean(story.active) : true;

    const prodSel = document.getElementById('s-productId');
    if (prodSel && story?.productId) {
      prodSel.value = story.productId;
    } else if (prodSel && prodSel.options.length) {
      prodSel.selectedIndex = 0;
    }

    modal.showModal();
  }

  async function handleImageUpload(file) {
    const errEl = document.getElementById('story-form-error');
    errEl.hidden = true;
    const formData = new FormData();
    formData.append('image', file);

    const res = await fetch('/api/admin/customer-stories/upload', {
      method: 'POST',
      credentials: 'same-origin',
      body: formData
    });
    if (!handleAuthStatus(res)) return;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      errEl.textContent = data.error || 'Image upload failed.';
      errEl.hidden = false;
      return;
    }
    document.getElementById('s-image').value = data.url;
    document.getElementById('s-image-preview').src = resolveImageSrc(data.url);
    showToast('Story photo uploaded successfully.');
  }

  async function handleFormSubmit(e) {
    e.preventDefault();
    const errEl = document.getElementById('story-form-error');
    const saveBtn = document.getElementById('save-story-btn');
    errEl.hidden = true;

    const payload = {
      customerName: document.getElementById('s-customerName').value.trim(),
      productId: document.getElementById('s-productId').value,
      rating: Number(document.getElementById('s-rating').value || 5),
      order: Number(document.getElementById('s-order').value || 0),
      quote: document.getElementById('s-quote').value.trim(),
      image: document.getElementById('s-image').value.trim(),
      verified: document.getElementById('s-verified').checked,
      active: document.getElementById('s-active').checked
    };

    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';

    try {
      const url = editingStoryId
        ? `/api/admin/customer-stories/${encodeURIComponent(editingStoryId)}`
        : '/api/admin/customer-stories';
      const method = editingStoryId ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!handleAuthStatus(res)) return;
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        errEl.textContent = data.error || 'Unable to save customer story.';
        errEl.hidden = false;
        return;
      }

      document.getElementById('story-modal').close();
      showToast(editingStoryId ? 'Customer story updated.' : 'Customer story added.');
      await loadStories();
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Story';
    }
  }

  async function toggleStoryStatus(storyId) {
    const story = stories.find(s => s.id === storyId);
    if (!story) return;
    const res = await fetch(`/api/admin/customer-stories/${encodeURIComponent(storyId)}`, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: !story.active })
    });
    if (!handleAuthStatus(res)) return;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(data.error || 'Unable to update story status.');
      return;
    }
    showToast(story.active ? 'Customer story disabled.' : 'Customer story enabled.');
    await loadStories();
  }

  async function confirmDelete() {
    if (!deletingStoryId) return;
    const btn = document.getElementById('confirm-delete-story-btn');
    btn.disabled = true;
    try {
      const res = await fetch(`/api/admin/customer-stories/${encodeURIComponent(deletingStoryId)}`, {
        method: 'DELETE',
        credentials: 'same-origin'
      });
      if (!handleAuthStatus(res)) return;
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Unable to remove story.');
        return;
      }
      document.getElementById('delete-story-modal').close();
      showToast('Customer story removed.');
      await loadStories();
    } finally {
      btn.disabled = false;
      deletingStoryId = null;
    }
  }

  async function initAdminAccess() {
    const healthRes = await fetch('/api/admin/health', { method: 'GET', credentials: 'same-origin' });
    if (!handleAuthStatus(healthRes)) return false;
    if (!healthRes.ok) return false;

    const meRes = await fetch('/api/auth/me', { method: 'GET', credentials: 'same-origin' });
    if (meRes.ok) {
      const meData = await meRes.json().catch(() => null);
      const user = meData?.authenticated ? meData.user : null;
      if (user) {
        const welcomeEl = document.getElementById('admin-welcome');
        const nameEl = document.getElementById('admin-name');
        if (welcomeEl) welcomeEl.textContent = 'Welcome back';
        if (nameEl) nameEl.textContent = user.name || user.email || 'Administrator';
      }
    }

    const gate = document.getElementById('admin-auth-gate');
    const app = document.getElementById('admin-app');
    if (gate) gate.hidden = true;
    if (app) app.hidden = false;

    const sidebar = document.getElementById('admin-sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    const toggleBtn = document.getElementById('sidebar-toggle');
    const closeBtn = document.getElementById('sidebar-close');
    if (sidebar && backdrop && toggleBtn) {
      const setOpen = open => {
        sidebar.classList.toggle('open', open);
        backdrop.hidden = !open;
        toggleBtn.setAttribute('aria-expanded', String(open));
      };
      toggleBtn.addEventListener('click', () => setOpen(true));
      closeBtn?.addEventListener('click', () => setOpen(false));
      backdrop.addEventListener('click', () => setOpen(false));
    }

    const logoutHandler = async e => {
      const btn = e.currentTarget;
      if (btn) btn.disabled = true;
      try {
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' } });
      } finally {
        window.location.replace('/login.html');
      }
    };
    document.getElementById('sidebar-logout-btn')?.addEventListener('click', logoutHandler);
    document.getElementById('topbar-logout-btn')?.addEventListener('click', logoutHandler);
    return true;
  }

  document.addEventListener('DOMContentLoaded', async () => {
    try {
      const ok = await initAdminAccess();
      if (!ok) return;

      document.getElementById('add-story-btn').addEventListener('click', () => openStoryModal(null));
      document.getElementById('close-story-modal').addEventListener('click', () => document.getElementById('story-modal').close());
      document.getElementById('cancel-story-modal')?.addEventListener('click', () => document.getElementById('story-modal').close());
      document.getElementById('cancel-story-btn').addEventListener('click', () => document.getElementById('story-modal').close());
      document.getElementById('story-form').addEventListener('submit', handleFormSubmit);

      document.getElementById('s-image').addEventListener('input', e => {
        document.getElementById('s-image-preview').src = resolveImageSrc(e.target.value.trim());
      });
      document.getElementById('s-image-file').addEventListener('change', e => {
        const file = e.target.files?.[0];
        if (file) handleImageUpload(file);
      });

      document.getElementById('stories-tbody').addEventListener('click', e => {
        const toggleBtn = e.target.closest('[data-toggle]');
        if (toggleBtn) {
          toggleStoryStatus(toggleBtn.dataset.toggle);
          return;
        }
        const editBtn = e.target.closest('[data-edit]');
        if (editBtn) {
          const item = stories.find(s => s.id === editBtn.dataset.edit);
          if (item) openStoryModal(item);
          return;
        }
        const delBtn = e.target.closest('[data-delete]');
        if (delBtn) {
          const item = stories.find(s => s.id === delBtn.dataset.delete);
          if (!item) return;
          deletingStoryId = item.id;
          document.getElementById('delete-story-name').textContent = item.customerName;
          document.getElementById('delete-story-modal').showModal();
        }
      });

      document.getElementById('cancel-delete-story-btn').addEventListener('click', () => {
        deletingStoryId = null;
        document.getElementById('delete-story-modal').close();
      });
      document.getElementById('confirm-delete-story-btn').addEventListener('click', confirmDelete);

      await Promise.all([loadProductsForDropdown(), loadStories()]);
    } catch {
      window.location.replace(LOGIN_REDIRECT);
    }
  });
})();